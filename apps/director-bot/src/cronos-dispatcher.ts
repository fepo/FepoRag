import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  StudioStore,
  type DepartmentConfig,
  type DepartmentId,
  type DispatchQueueItem,
  type ModelTier,
  type StudioTask,
} from '../../../packages/studio-core/dist/src/index.js';
import {
  JevClient,
  detectAgentStall,
  pruneContextBlocks,
  routeTaskModel,
  splitMarkdownBlocks,
  type ContextBlock,
} from '../../../packages/studio-jev/dist/src/index.js';
import { loadConfig } from './config.js';

export interface AntigravityConversationPayload {
  projectId?: string;
  title: string;
  model: ModelTier;
  tags: string[];
  prompt: Array<{ text: string }>;
}

export interface AntigravityConversationResult {
  conversation?: { id?: string };
}

export interface ConversationServiceClient {
  createConversation(payload: AntigravityConversationPayload): Promise<string | null>;
}

export interface CronosCycleOptions {
  store: StudioStore;
  jev: JevClient;
  conversationClient?: ConversationServiceClient | null;
  dryRun?: boolean;
  maxConcurrent?: number;
  staleMinutes?: number;
  projectId?: string;
}

export interface CronosDispatchAction {
  departmentId: DepartmentId;
  taskId: string | null;
  queueItemId: string | null;
  model: ModelTier;
  routingSource: string;
  estimatedTokensSaved: number;
  outcome: 'dispatched' | 'dry_run' | 'deferred_no_ls' | 'skipped_busy' | 'failed';
  conversationId: string | null;
  reason: string;
}

export interface CronosCycleReport {
  ranAt: string;
  paused: boolean;
  activeCount: number;
  stalledEscalations: string[];
  actions: CronosDispatchAction[];
  jevTelemetry: ReturnType<JevClient['getTelemetry']>;
}

export function createAntigravityConversationClient(env: {
  lsAddress?: string;
  csrfToken?: string;
  fetchFn?: typeof fetch;
}): ConversationServiceClient | null {
  const lsAddress = env.lsAddress?.trim();
  const csrfToken = env.csrfToken?.trim();
  if (!lsAddress || !csrfToken) return null;

  const fetchFn = env.fetchFn ?? fetch;
  return {
    async createConversation(payload) {
      const res = await fetchFn(
        `http://${lsAddress}/product.v1.ConversationService/CreateConversation`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Connect-Protocol-Version': '1',
            'x-antigravity-csrf-token': csrfToken,
          },
          body: JSON.stringify(payload),
        },
      );
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`ConversationService HTTP ${res.status}: ${body.slice(0, 200)}`);
      }
      const data = (await res.json()) as AntigravityConversationResult;
      return data.conversation?.id ?? null;
    },
  };
}

async function collectDepartmentContextBlocks(
  store: StudioStore,
  dept: DepartmentConfig,
): Promise<ContextBlock[]> {
  const docs = await store.readDepartmentDocs(dept.id);
  const blocks: ContextBlock[] = [];

  blocks.push(
    ...splitMarkdownBlocks(`studio/departments/${dept.id}/IDENTITY.md`, docs.identity, {
      pinned: true,
    }),
  );
  blocks.push(
    ...splitMarkdownBlocks(`studio/departments/${dept.id}/MEMORY.md`, docs.memory, {
      pinned: false,
    }),
  );
  blocks.push(
    ...splitMarkdownBlocks(`studio/departments/${dept.id}/RETROSPECTIVES.md`, docs.retrospectives, {
      pinned: false,
    }),
  );

  // Also offer relevant prospect docs so Jev can prune and include ONLY matching sections
  const docsDir = path.join(store.repoRoot, 'docs');
  try {
    const files = (await fs.readdir(docsDir)).filter((f) => f.endsWith('.md')).sort();
    for (const file of files) {
      const content = await fs.readFile(path.join(docsDir, file), 'utf-8');
      blocks.push(...splitMarkdownBlocks(`docs/${file}`, content, { pinned: false, maxBlockChars: 1600 }));
    }
  } catch {
    // docs/ optional in minimal test fixtures
  }

  return blocks;
}

function buildSurgicalPrompt(params: {
  dept: DepartmentConfig;
  task: StudioTask | null;
  queueItem: DispatchQueueItem | null;
  selectedBlocks: Array<{ sourcePath: string; title: string; content: string }>;
}): string {
  const { dept, task, queueItem, selectedBlocks } = params;
  const header = [
    `Assuma o cargo de **${dept.agentName}** (${dept.title} — \`${dept.id}\`) no FepoRag Studio.`,
    `Fronteiras 🟢: ${dept.ownedPaths.join(', ') || '(ver IDENTITY.md)'}`,
    `Proibido editar: ${dept.restrictedPaths.join(', ') || '(nenhum)'}`,
  ];

  if (task) {
    header.push(
      '',
      `### Tarefa Atribuída: ${task.id} — ${task.title}`,
      `Agente Pai: ${task.parentAgentId ?? 'tech-lead'} | Prioridade: ${task.priority}`,
      `Descrição: ${task.description}`,
      task.acceptanceCriteria.length > 0
        ? `Critérios de Aceitação:\n${task.acceptanceCriteria.map((c) => `- ${c}`).join('\n')}`
        : '',
    );
  }

  if (queueItem) {
    header.push('', `### Gatilho do Diretor / Cronos (${queueItem.id} — ${queueItem.kind})`, queueItem.summary);
  }

  header.push(
    '',
    '### Contexto Cirúrgico (podado via Jev)',
    ...selectedBlocks.map((b) => `#### ${b.sourcePath} — ${b.title}\n${b.content}`),
    '',
    'Ao concluir: rode validação/testes, atualize MEMORY.md/RETROSPECTIVES.md via `studio_log_learning`, mova a tarefa para `review` e publique Showcase se aplicável. Use `studio_get_state({ scope: "department", departmentId: "' +
      dept.id +
      '" })` para economizar tokens.',
  );

  return header.filter(Boolean).join('\n');
}

/**
 * Runs one autonomous Cronos cycle:
 * 1. Respects pause switch and Sacred Rule of Uninterrupted Focus (never interrupts verified_active agents).
 * 2. Uses Jev stall detector on stalled_warning departments and escalates genuine loops to Director Inbox.
 * 3. Consumes pending dispatch-queue items + ready backlog tasks, picks optimal model tier + pruned context via Jev,
 *    and dispatches conversations through Antigravity ConversationService.
 */
export async function runCronosDispatchCycle(
  options: CronosCycleOptions,
): Promise<CronosCycleReport> {
  const {
    store,
    jev,
    conversationClient = null,
    dryRun = false,
    maxConcurrent = 3,
    staleMinutes = 30,
    projectId,
  } = options;

  const ranAt = new Date().toISOString();
  const queue = await store.readDispatchQueue();

  if (queue.paused) {
    return {
      ranAt,
      paused: true,
      activeCount: 0,
      stalledEscalations: [],
      actions: [],
      jevTelemetry: jev.getTelemetry(),
    };
  }

  const [orgChart, tasks, audit, inbox] = await Promise.all([
    store.readOrgChart(),
    store.readTasks(),
    store.auditBacklog(staleMinutes),
    store.readInbox(),
  ]);

  const deptById = new Map(orgChart.departments.map((d) => [d.id, d]));
  const taskById = new Map(tasks.map((t) => [t.id, t]));

  const liveById = new Map<
    DepartmentId,
    Awaited<ReturnType<StudioStore['probeLiveActivity']>>
  >();
  for (const dept of orgChart.departments) {
    liveById.set(dept.id, await store.probeLiveActivity(dept));
  }

  // Count actively focused departments (Sacred Rule of Uninterrupted Focus)
  const busyDepts = new Set<DepartmentId>();
  const stalledEscalations: string[] = [];

  for (const dept of orgChart.departments) {
    const live = liveById.get(dept.id)!;
    const isActuallyRunning =
      live.lastStepStatus === 'RUNNING' ||
      (dept.status === 'working' &&
        (live.proofState === 'verified_active' || live.proofState === 'recent'));

    if (isActuallyRunning) {
      busyDepts.add(dept.id);
      continue;
    }

    if (dept.status === 'working' && live.proofState === 'stalled_warning') {
      const activeTask = dept.activeTaskId ? taskById.get(dept.activeTaskId) : null;
      const stall = await detectAgentStall(jev, {
        departmentId: dept.id,
        taskTitle: activeTask?.title ?? dept.activeTaskId ?? 'tarefa ativa',
        lastStepSecondsAgo: live.lastStepSecondsAgo,
        lastActionSnippet: live.lastActionSnippet,
        recentFileCount: live.recentFiles.length,
      });

      if (stall.isStalledLoop) {
        const alreadyOpen = inbox.some(
          (i) => i.status === 'open' && i.departmentId === dept.id && i.title.includes('[Cronos]'),
        );
        if (!alreadyOpen && !dryRun) {
          await store.postInboxItem({
            type: 'question',
            departmentId: dept.id,
            title: `[Cronos] Possível travamento em ${dept.agentName} (${dept.activeTaskId ?? dept.id})`,
            summary: `${stall.reason} Último trecho: ${live.lastActionSnippet ?? '(sem log recente)'}. Deseja reiniciar a tarefa em conversa limpa?`,
            options: [
              'Reiniciar tarefa em nova conversa limpa',
              'Aguardar mais um ciclo sem interromper',
            ],
          });
        }
        stalledEscalations.push(dept.id);
      }
      // Protect from concurrent double-dispatch until resolved
      busyDepts.add(dept.id);
    }
  }

  // Build candidate worklist: explicit pending queue items first, then newly unlocked backlog tasks
  interface DispatchCandidate {
    departmentId: DepartmentId;
    task: StudioTask | null;
    queueItem: DispatchQueueItem | null;
    preferredModel?: ModelTier | null;
  }

  const candidates: DispatchCandidate[] = [];
  const plannedDepts = new Set<DepartmentId>();

  for (const item of queue.items) {
    if (item.status !== 'pending') continue;
    // ops-watcher triggers simply mean "run backlog scan", which this cycle already executes!
    if (item.departmentId === 'ops-watcher' && item.kind === 'task_ready') {
      if (!dryRun) {
        await store.updateDispatchItem(item.id, {
          status: 'dispatched',
          dispatchedAt: ranAt,
          note: 'Processado diretamente pelo Cronos Dispatcher.',
        });
      }
      continue;
    }
    if (plannedDepts.has(item.departmentId)) continue;
    candidates.push({
      departmentId: item.departmentId,
      task: item.taskId ? (taskById.get(item.taskId) ?? null) : null,
      queueItem: item,
      preferredModel: item.preferredModel ?? null,
    });
    plannedDepts.add(item.departmentId);
  }

  for (const taskId of audit.readyToStart) {
    const task = taskById.get(taskId);
    if (!task) continue;
    if (task.acceptedByDirector === false) continue;
    if (plannedDepts.has(task.departmentId)) continue;
    candidates.push({
      departmentId: task.departmentId,
      task,
      queueItem: null,
    });
    plannedDepts.add(task.departmentId);
  }

  const actions: CronosDispatchAction[] = [];
  let runningCount = busyDepts.size;

  for (const cand of candidates) {
    const dept = deptById.get(cand.departmentId);
    if (!dept) continue;

    if (busyDepts.has(dept.id) || dept.status === 'waiting_director') {
      actions.push({
        departmentId: dept.id,
        taskId: cand.task?.id ?? null,
        queueItemId: cand.queueItem?.id ?? null,
        model: cand.preferredModel ?? 'flash',
        routingSource: 'deterministic',
        estimatedTokensSaved: 0,
        outcome: 'skipped_busy',
        conversationId: dept.activeConversationId ?? null,
        reason:
          dept.status === 'waiting_director'
            ? 'Departamento aguardando resposta na Inbox.'
            : 'Foco ininterrupto protegido (departamento ativo).',
      });
      continue;
    }

    if (runningCount >= maxConcurrent) {
      actions.push({
        departmentId: dept.id,
        taskId: cand.task?.id ?? null,
        queueItemId: cand.queueItem?.id ?? null,
        model: cand.preferredModel ?? 'flash',
        routingSource: 'deterministic',
        estimatedTokensSaved: 0,
        outcome: 'skipped_busy',
        conversationId: null,
        reason: `Limite de concorrência atingido (${runningCount}/${maxConcurrent}).`,
      });
      continue;
    }

    // 1. Model tier selection via Jev
    const routing = cand.preferredModel
      ? {
          model: cand.preferredModel,
          source: 'deterministic' as const,
          reason: `Modelo definido explicitamente (${cand.preferredModel}).`,
        }
      : await routeTaskModel(jev, {
          id: cand.task?.id ?? cand.queueItem?.id,
          title: cand.task?.title ?? cand.queueItem?.summary ?? `Continuar trabalho de ${dept.agentName}`,
          departmentId: dept.id,
          priority: cand.task?.priority ?? 'medium',
          description: cand.task?.description ?? cand.queueItem?.summary,
          acceptanceCriteria: cand.task?.acceptanceCriteria ?? [],
        });

    // 2. Context pruning via Jev
    const allBlocks = await collectDepartmentContextBlocks(store, dept);
    const pruned = await pruneContextBlocks(jev, {
      taskTitle: cand.task?.title ?? cand.queueItem?.summary ?? dept.mission,
      taskDescription: cand.task?.description ?? cand.queueItem?.summary,
      blocks: allBlocks,
      maxBlocks: 8,
      maxChars: 11000,
    });

    const promptText = buildSurgicalPrompt({
      dept,
      task: cand.task,
      queueItem: cand.queueItem,
      selectedBlocks: pruned.selected,
    });

    if (dryRun) {
      actions.push({
        departmentId: dept.id,
        taskId: cand.task?.id ?? null,
        queueItemId: cand.queueItem?.id ?? null,
        model: routing.model,
        routingSource: routing.source,
        estimatedTokensSaved: pruned.estimatedTokensSaved,
        outcome: 'dry_run',
        conversationId: null,
        reason: `${routing.reason} | Contexto podado: ${pruned.selected.length}/${allBlocks.length} blocos (~${pruned.estimatedTokensSaved} tokens economizados).`,
      });
      runningCount += 1;
      continue;
    }

    if (!conversationClient) {
      actions.push({
        departmentId: dept.id,
        taskId: cand.task?.id ?? null,
        queueItemId: cand.queueItem?.id ?? null,
        model: routing.model,
        routingSource: routing.source,
        estimatedTokensSaved: pruned.estimatedTokensSaved,
        outcome: 'deferred_no_ls',
        conversationId: null,
        reason: 'ANTIGRAVITY_LS_ADDRESS / ANTIGRAVITY_CSRF_TOKEN ausentes neste shell; aguardando ciclo via /automation.',
      });
      continue;
    }

    try {
      const convTitle = cand.task
        ? `[${dept.agentName}] ${cand.task.id}: ${cand.task.title}`
        : `[${dept.agentName}] ${cand.queueItem?.id ?? 'Diretiva'}`;

      const convId = await conversationClient.createConversation({
        ...(projectId ? { projectId } : {}),
        title: convTitle.slice(0, 96),
        model: routing.model,
        tags: ['feporag-studio', 'cronos', dept.id],
        prompt: [{ text: promptText }],
      });

      await store.updateDepartmentStatus(dept.id, 'working', {
        activeConversationId: convId,
        activeTaskId: cand.task?.id ?? dept.activeTaskId ?? null,
      });

      if (cand.task && cand.task.status === 'backlog') {
        await store.upsertTask({
          id: cand.task.id,
          title: cand.task.title,
          departmentId: cand.task.departmentId,
          status: 'in_progress',
        });
      }

      if (cand.queueItem) {
        await store.updateDispatchItem(cand.queueItem.id, {
          status: 'dispatched',
          dispatchedAt: new Date().toISOString(),
          conversationId: convId,
          preferredModel: routing.model,
          note: `${routing.reason} (~${pruned.estimatedTokensSaved} tokens economizados).`,
        });
      }

      actions.push({
        departmentId: dept.id,
        taskId: cand.task?.id ?? null,
        queueItemId: cand.queueItem?.id ?? null,
        model: routing.model,
        routingSource: routing.source,
        estimatedTokensSaved: pruned.estimatedTokensSaved,
        outcome: 'dispatched',
        conversationId: convId,
        reason: routing.reason,
      });
      runningCount += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (cand.queueItem) {
        await store.updateDispatchItem(cand.queueItem.id, {
          status: 'failed',
          note: msg,
        });
      }
      actions.push({
        departmentId: dept.id,
        taskId: cand.task?.id ?? null,
        queueItemId: cand.queueItem?.id ?? null,
        model: routing.model,
        routingSource: routing.source,
        estimatedTokensSaved: pruned.estimatedTokensSaved,
        outcome: 'failed',
        conversationId: null,
        reason: msg,
      });
    }
  }

  return {
    ranAt,
    paused: false,
    activeCount: runningCount,
    stalledEscalations,
    actions,
    jevTelemetry: jev.getTelemetry(),
  };
}

async function runCli(): Promise<void> {
  const cfg = loadConfig();
  const dryRun = process.argv.includes('--dry-run');
  const jsonOutput = process.argv.includes('--json');

  const store = new StudioStore(cfg.repoRoot);
  const jev = new JevClient({
    apiKey: cfg.typesafeApiKey,
    baseUrl: cfg.typesafeBaseUrl,
    model: cfg.typesafeJevModel,
  });
  const conversationClient = createAntigravityConversationClient({
    lsAddress: process.env.ANTIGRAVITY_LS_ADDRESS,
    csrfToken: process.env.ANTIGRAVITY_CSRF_TOKEN,
  });

  const report = await runCronosDispatchCycle({
    store,
    jev,
    conversationClient,
    dryRun,
    maxConcurrent: cfg.cronosMaxConcurrent,
    staleMinutes: cfg.cronosStaleMinutes,
    projectId: process.env.ANTIGRAVITY_PROJECT_ID,
  });

  if (jsonOutput) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(
    `[cronos] ${report.paused ? 'PAUSADO' : 'OK'} | ativos=${report.activeCount} | ações=${report.actions.length} | escalations=${report.stalledEscalations.length}`,
  );
  for (const a of report.actions) {
    console.log(
      `  • ${a.departmentId} (${a.taskId ?? a.queueItemId ?? '-'}) → ${a.outcome} [model=${a.model}/${a.routingSource}, saved~${a.estimatedTokensSaved}tok] — ${a.reason}`,
    );
  }
}

const isDirectRun =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  runCli().catch((err) => {
    console.error('[cronos] Erro fatal:', err);
    process.exit(1);
  });
}
