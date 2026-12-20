import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import {
  StudioStore,
  VALID_DEPARTMENTS,
  loadTaskSkillContext,
  type AgentMessage,
  type AgentMessageKind,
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
import { reviewPendingTasks } from './task-reviewer.js';
import { runOllamaConsultant } from './ollama-consultant.js';
import { parseTaskHandoffs, publishApprovedTaskHandoffs } from './task-handoff.js';
import { runInTaskWorktree } from './task-worktree.js';
import { withStudioState } from '../../../packages/studio-core/dist/src/index.js';
import type { TaskCheck, TaskCheckResult } from '../../../packages/studio-core/dist/src/index.js';
import { ensureCodexReady, runCodexAgent } from './codex-agent.js';
import { ensureGeminiReady, runGeminiAgent } from './gemini-agent.js';
import { assessAutonomousTask, autonomousFilesClean, planStudioWork, recoverInterruptedAutonomy, type StudioConsultant } from './autonomy.js';
import { routeOperationalIssueProactively } from './proactive-remediation.js';
import { runErrorQueueAgent, type ErrorQueueReport } from './error-queue-agent.js';
import {
  ensureOllamaModel,
  isOllamaLeaseActive,
  runOllamaAgent,
  withOllamaLease,
  type LocalAgentOptions,
  type LocalAgentResult,
} from './ollama-agent.js';
import {
  DEFAULT_DEEPSEEK_MODEL,
  isDeepSeekFallbackActive,
  isDeepSeekReasoningModel,
  markGeminiQuotaExhausted,
  readAgencyRuntimeConfig,
} from './runtime-config.js';
import { listInstalledOllamaModels, resolveCloudDeepSeekProviders } from './deepseek-provider.js';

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
  localAgent?: (options: LocalAgentOptions) => Promise<LocalAgentResult>;
  localReady?: () => Promise<void>;
  localModel?: string;
  localBaseUrl?: string;
  localMode?: 'auto' | 'prefer' | 'off';
  codexAgent?: (options: LocalAgentOptions) => Promise<LocalAgentResult>;
  codexReady?: () => Promise<void>;
  departmentId?: DepartmentId;
  runReviewCheck?: (check: TaskCheck, root: string) => Promise<TaskCheckResult>;
  worktreeMode?: boolean;
  worktreeRunner?: typeof runInTaskWorktree;
  consult?: StudioConsultant;
  /** Planejamento e revisão usam o mesmo Ollama; a fila local já é sequencial por ciclo. */
  localConsultant?: boolean;
  /** Exige Mini-Spec do arquiteto antes de rodar tarefas Tier 3 (pro) no Qwen local. */
  requireArchitectForPro?: boolean;
  /** Pausa a agência inteira (dispatch-queue.json paused=true) se o executor principal bater cota. */
  stopOnQuota?: boolean;
}

export interface CronosDispatchAction {
  departmentId: DepartmentId;
  taskId: string | null;
  queueItemId: string | null;
  model: string;
  routingSource: string;
  estimatedTokensSaved: number;
  outcome: 'dispatched' | 'completed_local' | 'completed_fallback' | 'deferred_local' | 'deferred_needs_architect' | 'dry_run' | 'deferred_no_ls' | 'skipped_busy' | 'failed';
  conversationId: string | null;
  reason: string;
}

export function isQuotaExceeded(message: string): boolean {
  return /\b(?:402|429)\b|resource[_ -]?exhausted|quota.{0,35}(?:exceed|exhaust|limit|reach)|(?:exceed|exhaust|reach|hit).{0,35}(?:quota|capacity|usage limit|rate limit|token limit)|rate[_ -]?limit(?:ed| exceeded)?|(?:tokens?|credits?) (?:are )?(?:exhausted|depleted)|no (?:tokens|credits) (?:left|remaining)|cota.{0,25}(?:esgotad|excedid)|limite de uso.{0,25}(?:atingid|excedid)/i.test(message);
}

export interface CronosCycleReport {
  ranAt: string;
  paused: boolean;
  activeCount: number;
  stalledEscalations: string[];
  actions: CronosDispatchAction[];
  jevTelemetry: ReturnType<JevClient['getTelemetry']>;
  reviewedTasks: string[];
  errorQueue?: ErrorQueueReport;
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

const CODER_DEPARTMENTS: ReadonlySet<DepartmentId> = new Set<DepartmentId>([
  'core-engineer',
  'art-tech',
  'pixel-artist',
  'ui-designer',
  'audio-designer',
  'item-designer',
  'world-builder',
  'qa-engineer',
]);

const NON_SHOWCASE_DEPARTMENTS: ReadonlySet<DepartmentId> = new Set<DepartmentId>([
  'ops-watcher',
  'repo-auditor',
]);

const AGENT_MESSAGE_KINDS: readonly AgentMessageKind[] = [
  'contract_request',
  'bug_report',
  'asset_request',
  'handoff_note',
  'tech_escalation',
  'answer',
];

export function resolveLocalModelForDepartment(
  deptId: DepartmentId,
  fallbackModel: string,
  options?: { coderModel?: string; availableModels?: Set<string> },
): string {
  const explicitCoder = options?.coderModel ?? process.env.OLLAMA_CODER_MODEL?.trim();
  if (!CODER_DEPARTMENTS.has(deptId)) return fallbackModel;
  const coderModel = explicitCoder || (isDeepSeekReasoningModel(fallbackModel) ? fallbackModel : 'qwen2.5-coder:7b');
  if (options?.availableModels && !options.availableModels.has(coderModel)) return fallbackModel;
  return coderModel;
}

export function parseAgentMessageLines(
  summary: string,
  fromDept: DepartmentId,
  taskId?: string | null,
): { summary: string; messages: Array<{ to: DepartmentId; kind: AgentMessageKind; title: string; body: string; taskId?: string | null; files?: string[] }> } {
  const lines = summary.split(/\r?\n/);
  const marked = lines.filter((line) => line.startsWith('MESSAGE_JSON:'));
  if (!marked.length) return { summary, messages: [] };
  const cleaned = lines.filter((line) => !line.startsWith('MESSAGE_JSON:')).join('\n').trim();
  const messages: Array<{ to: DepartmentId; kind: AgentMessageKind; title: string; body: string; taskId?: string | null; files?: string[] }> = [];
  for (const line of marked.slice(0, 3)) {
    try {
      const raw = JSON.parse(line.slice('MESSAGE_JSON:'.length)) as Record<string, unknown>;
      if (
        !raw ||
        typeof raw !== 'object' ||
        typeof raw.to !== 'string' ||
        !VALID_DEPARTMENTS.includes(raw.to as DepartmentId) ||
        raw.to === fromDept ||
        typeof raw.kind !== 'string' ||
        !AGENT_MESSAGE_KINDS.includes(raw.kind as AgentMessageKind) ||
        typeof raw.title !== 'string' ||
        !raw.title.trim() ||
        typeof raw.body !== 'string' ||
        !raw.body.trim()
      ) {
        continue;
      }
      messages.push({
        to: raw.to as DepartmentId,
        kind: raw.kind as AgentMessageKind,
        title: raw.title.trim().slice(0, 140),
        body: raw.body.trim().slice(0, 2000),
        taskId: taskId ?? null,
        files: Array.isArray(raw.files) ? raw.files.filter((f): f is string => typeof f === 'string').slice(0, 12) : undefined,
      });
    } catch {
      continue;
    }
  }
  return { summary: cleaned, messages };
}

export function parseAgentMessageLine(
  summary: string,
  fromDept: DepartmentId,
  taskId?: string | null,
): { summary: string; message?: { to: DepartmentId; kind: AgentMessageKind; title: string; body: string; taskId?: string | null; files?: string[] } } {
  const parsed = parseAgentMessageLines(summary, fromDept, taskId);
  return { summary: parsed.summary, message: parsed.messages[0] };
}

export function buildSurgicalPrompt(params: {
  dept: DepartmentConfig;
  task: StudioTask | null;
  queueItem: DispatchQueueItem | null;
  selectedBlocks: Array<{ sourcePath: string; title: string; content: string }>;
  skillContext?: string;
  incomingMessages?: AgentMessage[];
}): string {
  const { dept, task, queueItem, selectedBlocks, incomingMessages = [] } = params;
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
      task.autonomy ? `Arquivos permitidos nesta tarefa: ${task.autonomy.targetFiles.join(', ')}` : '',
      task.autonomousFailure ? `Tentativa anterior: ${task.autonomousFailure}` : '',
      task.acceptanceCriteria.length > 0
        ? `Critérios de Aceitação:\n${task.acceptanceCriteria.map((c) => `- ${c}`).join('\n')}`
        : '',
      task.deliveries?.at(-1)?.review?.outcome === 'changes_requested'
        ? `Correção solicitada: ${task.deliveries.at(-1)!.review!.reason}` : '',
    );
    if (task.architectSpec?.plan) {
      header.push(
        '',
        `### Plano Cirúrgico do Arquiteto (${task.architectSpec.authoredBy})`,
        `Arquivos-alvo: ${task.architectSpec.targetFiles.join(', ')}`,
        `Instruções exatas:\n${task.architectSpec.plan}`,
      );
    }
  }

  if (incomingMessages.length > 0) {
    header.push(
      '',
      '### Mensagens de Outros Departamentos',
      ...incomingMessages.slice(0, 4).map(
        (m) => `- [${m.id}] de \`${m.from}\` (${m.kind}): **${m.title}** — ${m.body.slice(0, 280)}`,
      ),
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
    'Ao concluir: rode todas as verificações obrigatórias, devolva resumo objetivo dos arquivos alterados e testes executados. Para conversar diretamente com outro departamento sem envolver o Diretor, use `post_message` / `resolve_message` (ou emita linhas `MESSAGE_JSON:{"to":"tech-lead","kind":"contract_request","title":"...","body":"..."}`).',
  );

  if (params.skillContext) header.push('', params.skillContext);

  return header.filter(Boolean).join('\n');
}

export interface DispatchCandidate {
  departmentId: DepartmentId;
  task: StudioTask | null;
  queueItem: DispatchQueueItem | null;
  preferredModel?: ModelTier | null;
  recovering?: boolean;
  /** True when woken by a peer contract_request/handoff_note that unblocks active work. */
  urgentPeer?: boolean;
}

export function prioritizeDispatchCandidates(candidates: DispatchCandidate[]): DispatchCandidate[] {
  const score = (c: DispatchCandidate) => (c.recovering ? 0 : (c.task || c.urgentPeer) ? 1 : 2);
  return [...candidates].sort((a, b) => score(a) - score(b));
}

function hasPerDeptCloudLease(worktreeMode?: boolean): boolean {
  return Boolean(worktreeMode) || resolveCloudDeepSeekProviders().length > 0;
}

const STALE_TECH_ESCALATION_MS = 24 * 60 * 60 * 1000;

async function cleanupStaleTechEscalations(
  store: StudioStore,
  tasks: StudioTask[],
  agentMessages: AgentMessage[],
  nowMs: number,
): Promise<number> {
  const taskStatusById = new Map(tasks.map((t) => [t.id, t.status]));
  let closed = 0;
  for (const msg of agentMessages) {
    if (msg.status !== 'open' || msg.kind !== 'tech_escalation') continue;
    const taskDone = Boolean(msg.taskId && taskStatusById.get(msg.taskId) === 'done');
    const createdMs = Date.parse(msg.createdAt ?? '');
    const tooOld = Number.isFinite(createdMs) && nowMs - createdMs >= STALE_TECH_ESCALATION_MS;
    if (!taskDone && !tooOld) continue;
    await withStudioState(store.repoRoot, async () => {
      await store.resolveAgentMessage({
        id: msg.id,
        reply: taskDone
          ? `Fechado automaticamente: tarefa ${msg.taskId} já concluída.`
          : 'Fechado automaticamente: escalada operacional expirada (>24h).',
      });
    }).catch(() => {});
    msg.status = 'resolved';
    closed += 1;
  }
  return closed;
}

const EMPTY_DELIVERY_MAX_RETRIES = 2;

export function countEmptyDeliveryRetries(messages: AgentMessage[], taskId: string): number {
  const needle = `Entrega sem arquivos registrados em ${taskId}`;
  return messages.filter((m) => m.title.includes(needle)).length;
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
    localAgent,
    localReady,
    localModel: requestedLocalModel,
    localBaseUrl,
    localMode = 'auto',
    codexAgent,
    codexReady,
    departmentId,
  } = options;
  const runtimeConfig = await readAgencyRuntimeConfig(store.repoRoot);
  const deepseekForced = runtimeConfig.aiMode === 'deepseek_only';
  const deepseekFallbackActive = isDeepSeekFallbackActive(runtimeConfig);
  const effectiveLocalMode = deepseekFallbackActive && localMode !== 'off' ? 'prefer' : localMode;
  const localModel =
    requestedLocalModel ??
    (deepseekFallbackActive
      ? runtimeConfig.deepseekModel
      : process.env.DEEPSEEK_MODEL?.trim() || process.env.OLLAMA_MODEL?.trim() || DEFAULT_DEEPSEEK_MODEL);
  const effectiveConversationClient = deepseekFallbackActive ? null : conversationClient;
  const localEnabled = Boolean(localAgent) && effectiveLocalMode !== 'off';
  const codexEnabled = Boolean(codexAgent) && !deepseekForced;
  const stopOnQuota = Boolean(options.stopOnQuota);
  let primaryQuotaReached = deepseekFallbackActive;

  const ranAt = new Date().toISOString();
  let queue = await store.readDispatchQueue();

  if (queue.paused) {
    return {
      ranAt,
      paused: true,
      activeCount: 0,
      stalledEscalations: [],
      actions: [],
      jevTelemetry: jev.getTelemetry(),
      reviewedTasks: [],
    };
  }

  if (!dryRun) await recoverInterruptedAutonomy(store, staleMinutes);
  const errorQueue = await runErrorQueueAgent({
    store,
    dryRun,
    departmentId,
  });
  if (!dryRun && (errorQueue.retried > 0 || errorQueue.skipped > 0 || errorQueue.rerouted > 0)) {
    queue = await store.readDispatchQueue();
  }
  const planning = !dryRun && !departmentId && options.consult
    ? planStudioWork(store, options.consult).catch((err: unknown) => {
        console.error('[autonomia] Ciclo de planejamento falhou:', err instanceof Error ? err.name : 'erro');
        return [];
      }) : null;
  if (planning && options.localConsultant) await planning;
  const reviewedTasks = dryRun ? [] : await reviewPendingTasks(store, options.runReviewCheck, departmentId,
    options.consult ? (task) => assessAutonomousTask(store, task, options.consult!) : undefined);
  if (!dryRun) await publishApprovedTaskHandoffs(store, departmentId);

  const [orgChart, tasks, audit, inbox, agentMessages] = await Promise.all([
    store.readOrgChart(),
    store.readTasks(),
    store.auditBacklog(staleMinutes),
    store.readInbox(),
    store.readAgentMessages(),
  ]);

  if (!dryRun) {
    await cleanupStaleTechEscalations(store, tasks, agentMessages, Date.parse(ranAt));
  }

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
  const quotaFailedDepts = new Set<DepartmentId>();
  const stalledEscalations: string[] = [];

  for (const dept of orgChart.departments) {
    const live = liveById.get(dept.id)!;
    if (dept.status === 'working' && /^(?:ollama|codex)-/.test(dept.activeConversationId ?? '')) {
      busyDepts.add(dept.id);
      const workerRoot = hasPerDeptCloudLease(options.worktreeMode) && (dept.activeConversationId?.startsWith('codex-') || resolveCloudDeepSeekProviders().length > 0)
        ? path.join(store.repoRoot, '.task-worker', dept.id) : store.repoRoot;
      if ((!departmentId || dept.id === departmentId) && !(await isOllamaLeaseActive(workerRoot))) {
        stalledEscalations.push(dept.id);
        if (!dryRun) {
          const activeTask = dept.activeTaskId ? taskById.get(dept.activeTaskId) : null;
          const lostTaskId = dept.activeTaskId ?? activeTask?.id ?? null;
          await withStudioState(store.repoRoot, async () => {
            await store.updateDepartmentStatus(dept.id, 'idle', { activeTaskId: null, activeConversationId: null });
            if (activeTask && activeTask.status === 'in_progress') {
              await store.upsertTask({ id: activeTask.id, title: activeTask.title, departmentId: activeTask.departmentId, status: 'backlog' });
            }
          });
          dept.status = 'idle';
          dept.activeTaskId = null;
          dept.activeConversationId = null;
          if (activeTask && activeTask.status === 'in_progress') {
            activeTask.status = 'backlog';
          }
          await routeOperationalIssueProactively(store, {
            sourceDepartmentId: dept.id,
            sourceTaskId: lostTaskId,
            title: `Execução local interrompida em ${lostTaskId ?? dept.id}`,
            summary: 'O processo local encerrou antes de finalizar. Tarefa devolvida para retomada automática.',
            preferredOwner: 'ops-watcher',
            category: 'executor_infra',
            createTask: false,
          });
        }
      }
      continue;
    }
    if ((localEnabled || codexEnabled) && dept.status === 'working' &&
      /(?:^|_)(?:ERROR|FAILED|FAILURE)$/i.test(live.lastStepStatus ?? '') &&
      isQuotaExceeded(live.lastActionSnippet ?? '') && (dept.activeTaskId || dept.activeConversationId)) {
      quotaFailedDepts.add(dept.id);
      primaryQuotaReached = true;
      if (!dryRun) {
        await markGeminiQuotaExhausted(store.repoRoot, live.lastActionSnippet ?? 'Cota do Gemini esgotada.').catch(() => {});
      }
      continue;
    }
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
        if (!dryRun && (!departmentId || dept.id === departmentId)) {
          await routeOperationalIssueProactively(store, {
            sourceDepartmentId: dept.id,
            sourceTaskId: dept.activeTaskId ?? null,
            title: `Destravar ${dept.activeTaskId ?? dept.id} (${dept.agentName})`,
            summary: `${stall.reason} Último trecho: ${live.lastActionSnippet ?? '(sem log recente)'}.`,
            preferredOwner: activeTask?.parentAgentId ?? 'tech-lead',
            category: 'stall_recovery',
            createTask: false,
          });
        }
        stalledEscalations.push(dept.id);
      }
      // Protect from concurrent double-dispatch until resolved
      busyDepts.add(dept.id);
    }
  }

  // Recover non-autonomy tasks orphaned in `in_progress` when their department is idle and no local worker holds a lease
  if (!dryRun) {
    const repoLeaseActive = await isOllamaLeaseActive(store.repoRoot);
    if (!repoLeaseActive) {
      for (const task of tasks) {
        if (task.autonomy || task.status !== 'in_progress') continue;
        if (departmentId && task.departmentId !== departmentId) continue;
        const dept = deptById.get(task.departmentId);
        if (!dept || dept.status !== 'idle') continue;
        const workerLeaseActive = await isOllamaLeaseActive(path.join(store.repoRoot, '.task-worker', dept.id));
        if (workerLeaseActive) continue;
        await withStudioState(store.repoRoot, async () => {
          const fresh = (await store.readTasks()).find((item) => item.id === task.id);
          if (!fresh || fresh.autonomy || fresh.status !== 'in_progress') return;
          await store.upsertTask({ id: fresh.id, title: fresh.title, departmentId: fresh.departmentId, status: 'backlog' });
        });
        task.status = 'backlog';
        if (!audit.readyToStart.includes(task.id) && (!task.dependsOn?.length || task.dependsOn.every((depId) => taskById.get(depId)?.status === 'done'))) {
          audit.readyToStart.push(task.id);
        }
      }
    }
  }

  // Build candidate worklist: explicit pending queue items first, then newly unlocked backlog tasks
  const candidates: DispatchCandidate[] = [];
  const plannedDepts = new Set<DepartmentId>();
  const approvedShowcases = new Set((await store.readShowcases()).filter((item) => item.status === 'approved').map((item) => item.id));

  for (const id of quotaFailedDepts) {
    const dept = deptById.get(id)!;
    const task = dept.activeTaskId ? taskById.get(dept.activeTaskId) ?? null : null;
    const item = queue.items.find((entry) => entry.departmentId === id &&
      entry.conversationId && entry.conversationId === dept.activeConversationId) ?? null;
    if (!task && !item) continue;
    candidates.push({ departmentId: id, task, queueItem: item, recovering: true });
    plannedDepts.add(id);
  }

  for (const item of queue.items) {
    if (item.status !== 'pending') continue;
    if (departmentId && item.departmentId !== departmentId) continue;
    if (item.taskId && taskById.get(item.taskId)?.status === 'done') {
      if (!dryRun) {
        await store.updateDispatchItem(item.id, {
          status: 'dispatched',
          dispatchedAt: ranAt,
          note: `Tarefa ${item.taskId} já concluída (limpeza automática Tier 0).`,
        });
      }
      continue;
    }
    if (
      item.kind === 'inbox_resolved' &&
      !item.taskId &&
      /(?:Aprovado|Resolvido)\s+pelo\s+Diretor\.?$/i.test(item.summary.trim())
    ) {
      if (!dryRun) {
        await store.updateDispatchItem(item.id, {
          status: 'dispatched',
          dispatchedAt: ranAt,
          note: 'Confirmação genérica da Diretoria já registrada (0 tokens).',
        });
      }
      continue;
    }
    if (item.taskId && !audit.readyToStart.includes(item.taskId) && !quotaFailedDepts.has(item.departmentId)) continue;
    if (item.taskId && taskById.get(item.taskId)?.acceptedByDirector === false) continue;
    if (item.kind === 'showcase_reviewed' && item.sourceId && approvedShowcases.has(item.sourceId)) {
      if (!dryRun) await store.updateDispatchItem(item.id, { status: 'dispatched', dispatchedAt: ranAt,
        note: 'Showcase aprovado. O backlog é verificado neste ciclo.' });
      continue;
    }
    // ops-watcher triggers are handled deterministically by Cronos Dispatcher (0 LLM tokens!)
    if (
      item.departmentId === 'ops-watcher' &&
      (item.kind === 'task_ready' || item.kind === 'showcase_reviewed' || item.kind === 'inbox_resolved')
    ) {
      if (!dryRun) {
        await store.updateDispatchItem(item.id, {
          status: 'dispatched',
          dispatchedAt: ranAt,
          note: 'Processado diretamente pelo Cronos Dispatcher (Tier 0).',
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

  const activeRoster = runtimeConfig.activeSprintRoster?.length
    ? new Set(runtimeConfig.activeSprintRoster)
    : null;

  for (const taskId of audit.readyToStart) {
    const task = taskById.get(taskId);
    if (!task) continue;
    if (task.acceptedByDirector === false) continue;
    if (plannedDepts.has(task.departmentId)) continue;
    if (activeRoster && !activeRoster.has(task.departmentId) && task.departmentId !== departmentId) {
      const hasOpenPeerMsg = agentMessages.some(
        (m) => m.status === 'open' && m.to === task.departmentId && m.kind !== 'tech_escalation',
      );
      if (task.priority !== 'high' && !hasOpenPeerMsg) continue;
    }
    candidates.push({
      departmentId: task.departmentId,
      task,
      queueItem: null,
    });
    plannedDepts.add(task.departmentId);
  }

  // Wake up idle departments that have open peer messages waiting (autonomous inter-agent dialogue)
  for (const dept of orgChart.departments) {
    if (departmentId && dept.id !== departmentId) continue;
    if (dept.id === 'ops-watcher') continue;
    if (plannedDepts.has(dept.id) || busyDepts.has(dept.id) || dept.status !== 'idle') continue;
    const openForDept = agentMessages.filter(
      (m) => m.status === 'open' && m.to === dept.id && m.kind !== 'tech_escalation',
    );
    if (openForDept.length === 0) continue;
    const urgentPeer = openForDept.some(
      (m) => m.kind === 'contract_request' || m.kind === 'handoff_note' || m.kind === 'bug_report',
    );
    candidates.push({
      departmentId: dept.id,
      task: null,
      queueItem: null,
      urgentPeer,
    });
    plannedDepts.add(dept.id);
  }

  // Prioritize real tasks and unblocking peer messages over taskless admin chatter
  const orderedCandidates = prioritizeDispatchCandidates(candidates);

  const actions: CronosDispatchAction[] = [];
  const parallelLocal: Array<Promise<CronosDispatchAction>> = [];
  const writeStudio = <T>(work: () => Promise<T>) => withStudioState(store.repoRoot, work);
  let runningCount = busyDepts.size;
  const allowCloudParallel = resolveCloudDeepSeekProviders().length > 0;

  for (const cand of orderedCandidates) {
    const dept = deptById.get(cand.departmentId);
    if (!dept) continue;
    if (departmentId && dept.id !== departmentId) continue;
    const isolated = Boolean(options.worktreeMode || cand.task?.autonomy);

    if ((!cand.recovering && busyDepts.has(dept.id)) || dept.status === 'waiting_director') {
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

    const routingBefore = jev.getTelemetry();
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

    let skillContext: string;
    try {
      skillContext = await loadTaskSkillContext(store.repoRoot, cand.task, tasks);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      if (!dryRun) {
        await routeOperationalIssueProactively(store, {
          sourceDepartmentId: dept.id,
          sourceTaskId: cand.task?.id ?? null,
          sourceQueueItemId: cand.queueItem?.id ?? null,
          title: `Corrigir skill ausente em ${cand.task?.id ?? dept.id}`,
          summary: reason,
          preferredOwner: 'tech-lead',
          category: 'workflow_handoff',
          createTask: true,
        });
      }
      actions.push({ departmentId: dept.id, taskId: cand.task?.id ?? null, queueItemId: cand.queueItem?.id ?? null,
        model: routing.model, routingSource: routing.source, estimatedTokensSaved: 0, outcome: 'failed', conversationId: null, reason });
      continue;
    }

    // 2. Context pruning via Jev
    const allBlocks = await collectDepartmentContextBlocks(store, dept);
    const pruned = await pruneContextBlocks(jev, {
      taskTitle: cand.task?.title ?? cand.queueItem?.summary ?? dept.mission,
      taskDescription: cand.task?.description ?? cand.queueItem?.summary,
      blocks: allBlocks,
      maxBlocks: 8,
      maxChars: Math.max(0, 11000 - skillContext.length),
      targetFiles: cand.task?.architectSpec?.targetFiles ?? cand.task?.autonomy?.targetFiles,
      departmentId: dept.id,
    });
    const routingAfter = jev.getTelemetry();
    const routingMetrics = {
      routingEstimatedUsd: routingAfter.estimatedUsd - routingBefore.estimatedUsd,
      routingInputTokens: routingAfter.inputTokens - routingBefore.inputTokens,
      routingOutputTokens: routingAfter.outputTokens - routingBefore.outputTokens,
    };

    const incomingMessages = agentMessages.filter((m) => m.status === 'open' && m.to === dept.id);
    const promptText = buildSurgicalPrompt({
      dept,
      task: cand.task,
      queueItem: cand.queueItem,
      selectedBlocks: pruned.selected,
      skillContext,
      incomingMessages,
    });
    const useCustomLocalAgent = localAgent !== undefined && localAgent !== runOllamaAgent;
    const deptLocalModel = useCustomLocalAgent
      ? localModel
      : resolveLocalModelForDepartment(dept.id, localModel);

    const hasArchitectSpec = Boolean(cand.task?.architectSpec?.plan);
    const canUseCloud = Boolean(effectiveConversationClient && !cand.recovering && !primaryQuotaReached);
    const enforceArchitectGate = options.requireArchitectForPro ??
      (process.env.CRONOS_REQUIRE_ARCHITECT_FOR_PRO !== '0' && !useCustomLocalAgent);
    const needsArchitectBeforeLocal = Boolean(
      enforceArchitectGate &&
      routing.model === 'pro' &&
      !hasArchitectSpec &&
      !primaryQuotaReached &&
      !deepseekFallbackActive &&
      effectiveLocalMode !== 'prefer' &&
      !cand.recovering,
    );
    const allowCloudDespiteWorktree = canUseCloud && !codexEnabled && effectiveLocalMode !== 'prefer' && !cand.task?.autonomy && !hasArchitectSpec && routing.model !== 'flash_lite';
    const localReason = cand.recovering ? 'Cota esgotada na conversa anterior — failover automático DeepSeek gratuito.'
      : deepseekForced ? `Modo DeepSeek 100% gratuito ativo (${deptLocalModel}).`
      : deepseekFallbackActive ? `Failover automático para DeepSeek gratuito ativo (${deptLocalModel}).`
      : primaryQuotaReached ? 'Cota do executor principal esgotada neste ciclo — failover DeepSeek gratuito.'
      : hasArchitectSpec ? 'Plano cirúrgico do Arquiteto anexado — executando no worker local ($0).'
      : !effectiveConversationClient ? 'Executor principal indisponível — usando DeepSeek/Ollama local.'
      : effectiveLocalMode === 'prefer' ? 'Execução local solicitada.'
      : 'Tarefa simples direcionada ao modelo local.';
    const needsFallback = Boolean(
      cand.recovering ||
      primaryQuotaReached ||
      !effectiveConversationClient ||
      (isolated && !allowCloudDespiteWorktree),
    );
    const useLocal = localEnabled && (
      effectiveLocalMode === 'prefer' ||
      routing.model === 'flash_lite' ||
      hasArchitectSpec ||
      (needsFallback && !codexEnabled)
    );
    const useCodex = codexEnabled && needsFallback && !useLocal;
    const deferProForArchitect = async (): Promise<CronosDispatchAction> => {
      const taskLabel = cand.task?.id ?? dept.id;
      if (!dryRun) {
        await writeStudio(() => store.postAgentMessage({
          from: dept.id,
          to: 'tech-lead',
          kind: 'contract_request',
          taskId: cand.task?.id ?? null,
          title: `[Maestro] Mini-Spec necessário para ${taskLabel}`,
          body: `Tarefa Tier 3 (pro) aguardando studio_write_architect_spec antes de rodar no Qwen local.`,
        }));
      }
      return {
        departmentId: dept.id,
        taskId: cand.task?.id ?? null,
        queueItemId: cand.queueItem?.id ?? null,
        model: routing.model,
        routingSource: 'maestro_gate',
        estimatedTokensSaved: pruned.estimatedTokensSaved,
        outcome: 'deferred_needs_architect',
        conversationId: null,
        reason: 'Aguardando Mini-Spec do Gemini Maestro (studio_write_architect_spec).',
      };
    };

    const dispatchLocal = async (reason: string, executor: 'ollama' | 'codex' = 'ollama'): Promise<CronosDispatchAction> => {
      const stillNeedsArchitect = Boolean(
        enforceArchitectGate &&
        routing.model === 'pro' &&
        !hasArchitectSpec &&
        !primaryQuotaReached &&
        !deepseekFallbackActive &&
        effectiveLocalMode !== 'prefer' &&
        !cand.recovering,
      );
      if (executor === 'ollama' && stillNeedsArchitect) {
        return deferProForArchitect();
      }
      let selectedExecutor = executor;
      const action = (outcome: CronosDispatchAction['outcome'], detail: string, id: string | null = null): CronosDispatchAction => ({
        departmentId: dept.id, taskId: cand.task?.id ?? null, queueItemId: cand.queueItem?.id ?? null,
        model: selectedExecutor === 'codex' ? 'codex' : deptLocalModel, routingSource: selectedExecutor, estimatedTokensSaved: pruned.estimatedTokensSaved,
        outcome, conversationId: id, reason: detail,
      });
      try {
        if (executor === 'codex') await codexReady?.();
        else await localReady?.();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (executor === 'codex' && localEnabled) {
          if (stillNeedsArchitect) return deferProForArchitect();
          return dispatchLocal(message + ' Usando Qwen local.');
        }
        return action('deferred_local', message);
      }
      const usePerDeptLease = (isolated || allowCloudParallel) && (executor === 'codex' || allowCloudParallel);
      const leaseRoot = usePerDeptLease ? path.join(store.repoRoot, '.task-worker', dept.id) : store.repoRoot;
      const result = await withOllamaLease(leaseRoot, async () => {
        const executionStarted = Date.now();
        let id = selectedExecutor + '-' + randomUUID();
        const start = await writeStudio(async () => {
          const [freshOrg, freshTasks] = await Promise.all([store.readOrgChart(), store.readTasks()]);
          const freshDept = freshOrg.departments.find((d) => d.id === dept.id);
          const freshTask = cand.task ? freshTasks.find((t) => t.id === cand.task?.id) : null;
          if (!freshDept || freshDept.status === 'waiting_director' ||
            (freshDept.status === 'working' && (!cand.recovering || freshDept.activeConversationId !== dept.activeConversationId)) ||
            (freshTask?.autonomy && (freshTask.autonomousAttempts ?? 0) >= 3) ||
            (cand.task && (!freshTask || (freshTask.status !== 'backlog' && !(cand.recovering && freshTask.status === 'in_progress'))))) {
            return null;
          }
          await store.updateDepartmentStatus(dept.id, 'working', { activeConversationId: id, activeTaskId: cand.task?.id ?? null });
          if (freshTask && freshTask.status === 'backlog') {
            await store.upsertTask({ id: freshTask.id, title: freshTask.title, departmentId: dept.id, status: 'in_progress',
              ...(freshTask.autonomy ? { autonomousAttempts: (freshTask.autonomousAttempts ?? 0) + 1 } : {}) });
          }
          return { freshTask };
        });
        if (!start) return action('skipped_busy', 'O estado da tarefa mudou antes da execução local.');
        const { freshTask } = start;
        const executionDept = freshTask?.autonomy ? { ...dept, ownedPaths: freshTask.autonomy.targetFiles } : dept;
        try {
          const execute = async (repoRoot: string): Promise<LocalAgentResult> => {
            const explicitTargets = freshTask?.architectSpec?.targetFiles ?? freshTask?.autonomy?.targetFiles;
            const inferredTargets = !explicitTargets?.length && freshTask?.description
              ? [...freshTask.description.matchAll(/\b((?:apps|packages|tools)\/[A-Za-z0-9._/-]+\.(?:ts|tsx|js|mjs|cjs|json|css|md))\b/g)]
                  .map((m) => m[1]!)
                  .slice(0, 2)
              : [];
            const preloadFiles = explicitTargets?.length ? explicitTargets : inferredTargets;
            const agentOptions: LocalAgentOptions = {
              repoRoot, department: executionDept, model: deptLocalModel, baseUrl: localBaseUrl,
              requiredChecks: freshTask?.verificationChecks,
              ...(preloadFiles.length ? { preloadFiles } : {}),
              onPostMessage: async (msg) => {
                if (!VALID_DEPARTMENTS.includes(msg.to as DepartmentId) || msg.to === dept.id) {
                  throw new Error(`Destinatário inválido: ${msg.to}`);
                }
                const created = await writeStudio(() =>
                  store.postAgentMessage({
                    from: dept.id,
                    to: msg.to as DepartmentId,
                    kind: (AGENT_MESSAGE_KINDS.includes(msg.kind as AgentMessageKind) ? msg.kind : 'handoff_note') as AgentMessageKind,
                    taskId: freshTask?.id ?? null,
                    title: msg.title.trim().slice(0, 140),
                    body: msg.body.trim().slice(0, 2000),
                    files: msg.files?.slice(0, 12),
                  }),
                );
                return `Mensagem registrada (${created.id}) para ${created.to}.`;
              },
              onResolveMessage: async (msgId, reply) => {
                const resolved = await writeStudio(() => store.resolveAgentMessage({ id: msgId, reply }));
                return `Mensagem ${resolved.id} marcada como resolvida.`;
              },
              prompt: cand.recovering ? `${promptText}\nA conversa anterior falhou por cota. Confira alterações existentes antes de continuar.` : promptText,
            };
            let result: LocalAgentResult;
            if (selectedExecutor === 'codex') {
              try {
                result = await codexAgent!(agentOptions);
              } catch (err) {
                const message = err instanceof Error ? err.message : String(err);
                if (stopOnQuota && isQuotaExceeded(message)) {
                  primaryQuotaReached = true;
                  if (!dryRun) {
                    await markGeminiQuotaExhausted(store.repoRoot, message).catch(() => {});
                    await store.setStudioPaused(true).catch(() => {});
                  }
                  throw err;
                }
                if (!localEnabled || (!isQuotaExceeded(message) && !message.startsWith('Codex bloqueado:'))) throw err;
                await localReady?.();
                selectedExecutor = 'ollama';
                id = 'ollama-' + randomUUID();
                await writeStudio(() => store.updateDepartmentStatus(dept.id, 'working', { activeConversationId: id }));
                const fallback = () => localAgent!({
                  ...agentOptions,
                  prompt: agentOptions.prompt + '\nO Codex foi interrompido. Confira alterações parciais antes de continuar.',
                });
                const local = isolated ? await withOllamaLease(store.repoRoot, fallback) : await fallback();
                if (!local) throw new Error('Qwen local ocupado.');
                result = local;
              }
            } else {
              result = await localAgent!(agentOptions);
            }
            return result;
          };
          const result = isolated
            ? await (options.worktreeRunner ?? runInTaskWorktree)(store.repoRoot, executionDept, execute)
            : await execute(store.repoRoot);
          const executorLabel = selectedExecutor === 'codex' ? 'Codex' : 'Ollama';
          let missingFilesIssue = false;
          let emptyDeliveryEscalated = false;
          await writeStudio(async () => {
            const parsedMsgs = parseAgentMessageLines(result.summary, dept.id, freshTask?.id ?? null);
            result.summary = parsedMsgs.summary;
            for (const msg of parsedMsgs.messages) {
              await store.postAgentMessage({ from: dept.id, ...msg });
            }
            let handoffSummary: string | undefined;
            if (freshTask && (freshTask.skillIds?.includes('preparar-handoff') || freshTask.autonomy)) {
              try {
                const parsed = parseTaskHandoffs(result.summary, freshTask);
                if (parsed.handoffs.length && !result.files.length) throw new Error('O handoff exige arquivos de entrega registrados.');
                if (parsed.handoffs.length) handoffSummary = result.summary;
                result.summary = parsed.summary;
              } catch (err) {
                await store.postAgentMessage({
                  from: dept.id,
                  to: 'tech-lead',
                  kind: 'tech_escalation',
                  taskId: freshTask.id,
                  title: `[Handoff] ${freshTask.id} precisa de ajuste`,
                  body: err instanceof Error ? err.message : String(err),
                });
              }
            }
            if (freshTask && result.files.length) await store.submitTaskDelivery(freshTask.id, result.files, {
              executor: selectedExecutor,
              durationMs: Date.now() - executionStarted,
              ...routingMetrics,
              model: selectedExecutor === 'codex' ? 'codex' : (result.model ?? deptLocalModel),
              localInputTokens: result.promptTokens ?? 0,
              localOutputTokens: result.completionTokens ?? 0,
              stepsUsed: result.stepsUsed ?? 0,
              ...(handoffSummary ? { handoffSummary } : {}),
            });
            else if (freshTask) {
              if (freshTask.reviewPolicy === 'technical') {
                const priorEmptyRetries = countEmptyDeliveryRetries(agentMessages, freshTask.id);
                if (priorEmptyRetries >= EMPTY_DELIVERY_MAX_RETRIES || freshTask.id.startsWith('FIX-')) {
                  await store.upsertTask({
                    id: freshTask.id,
                    title: freshTask.title,
                    departmentId: dept.id,
                    status: 'review',
                    ...(freshTask.autonomy ? { autonomousFailure: 'Limite de tentativas sem arquivos atingido. Revisão do Tech Lead necessária.' } : {}),
                  });
                  await store.postAgentMessage({
                    from: dept.id,
                    to: 'tech-lead',
                    kind: 'handoff_note',
                    taskId: freshTask.id,
                    title: `[Revisão] ${freshTask.id} sem arquivos após ${priorEmptyRetries + 1} execuções`,
                    body: `Último resumo do executor: ${result.summary.slice(0, 600)}`,
                  });
                  emptyDeliveryEscalated = true;
                } else {
                  await store.upsertTask({
                    id: freshTask.id,
                    title: freshTask.title,
                    departmentId: dept.id,
                    status: 'backlog',
                    ...(freshTask.autonomy ? { autonomousFailure: 'Entrega bloqueada: nenhum arquivo alterado no repositório.' } : {}),
                  });
                  missingFilesIssue = true;
                }
              } else {
                await store.upsertTask({ id: freshTask.id, title: freshTask.title, departmentId: dept.id, status: 'review' });
              }
            }
            await store.logLearning({
              departmentId: dept.id,
              memoryNote: `${freshTask?.id ?? cand.queueItem?.id ?? 'Diretiva'}: ${result.summary}`,
              retrospective: {
                context: `Execução local ${freshTask?.id ?? cand.queueItem?.id ?? dept.id}`,
                wentWell: result.summary, friction: 'Execução por ' + executorLabel + '.',
                lesson: `Verificações executadas: ${result.checks.join(', ') || 'sem alterações verificadas'}.`,
              },
            });
            // Only publish Showcase for real file deliverables from producing/QA departments (never empty, FIX-*, or ops-watcher loops)
            if (result.files.length > 0 && !NON_SHOWCASE_DEPARTMENTS.has(dept.id) && !freshTask?.id.startsWith('FIX-')) await store.postShowcase({
              milestone: freshTask?.milestone ?? orgChart.currentMilestone, departmentId: dept.id,
              title: `${freshTask?.id ?? 'Diretiva'} — ${dept.agentName} (${executorLabel})`,
              summary: result.summary, previewFiles: result.files,
            });
            await store.updateDepartmentStatus(dept.id, 'reviewing', { activeConversationId: id, activeTaskId: cand.task?.id ?? null });
            if (cand.queueItem) await store.updateDispatchItem(cand.queueItem.id, {
              status: 'dispatched', dispatchedAt: new Date().toISOString(), conversationId: id,
              note: `${reason} ${result.summary}`.slice(0, 4000),
            });
          });
          if (missingFilesIssue && !emptyDeliveryEscalated && freshTask) {
            await routeOperationalIssueProactively(store, {
              sourceDepartmentId: dept.id,
              sourceTaskId: freshTask.id,
              title: `Entrega sem arquivos registrados em ${freshTask.id}`,
              summary: 'O executor não informou arquivos para revisão independente; tarefa devolvida ao backlog.',
              preferredOwner: dept.id,
              category: 'review_config',
              createTask: false,
            });
          }
          return action(selectedExecutor === 'codex' ? 'completed_fallback' : 'completed_local', `${reason} Entrega enviada para revisão.`, id);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          // Busy local GPU is a normal transient condition — defer silently without Inbox spam
          if (/Qwen local ocupado|Outro agente local/i.test(msg)) {
            await writeStudio(async () => {
              await store.updateDepartmentStatus(dept.id, 'idle', { activeTaskId: null, activeConversationId: null });
              if (freshTask && freshTask.status === 'in_progress') {
                await store.upsertTask({ id: freshTask.id, title: freshTask.title, departmentId: dept.id, status: 'backlog' });
              }
            });
            return action('deferred_local', msg, null);
          }
          if (freshTask?.autonomy) {
            const clean = await autonomousFilesClean(store.repoRoot, freshTask.autonomy.targetFiles).catch(() => false);
            const retry = clean && (freshTask.autonomousAttempts ?? 0) + 1 < 3;
            await writeStudio(async () => {
              await store.upsertTask({ id: freshTask.id, title: freshTask.title, departmentId: dept.id,
                status: retry ? 'backlog' : 'review', autonomousFailure: msg.slice(0, 1200) });
              await store.updateDepartmentStatus(dept.id, 'idle', { activeTaskId: null, activeConversationId: null });
              if (!retry && cand.queueItem) {
                await store.updateDispatchItem(cand.queueItem.id, { status: 'failed', note: msg.slice(0, 1200), conversationId: id });
              }
            });
            if (!retry) {
              await routeOperationalIssueProactively(store, {
                sourceDepartmentId: dept.id,
                sourceTaskId: freshTask.id,
                sourceQueueItemId: cand.queueItem?.id ?? null,
                title: `Corrigir falha autônoma em ${freshTask.id}`,
                summary: msg.slice(0, 1000),
                preferredOwner: 'tech-lead',
                createTask: true,
              });
            }
            return action('failed', retry ? 'Falha isolada. Nova tentativa agendada.' : msg, id);
          }
          await writeStudio(async () => {
            await store.updateDepartmentStatus(dept.id, 'idle', { activeTaskId: null, activeConversationId: null });
            if (freshTask && freshTask.status === 'in_progress') {
              await store.upsertTask({ id: freshTask.id, title: freshTask.title, departmentId: dept.id, status: 'backlog' });
            }
            if (cand.queueItem) await store.updateDispatchItem(cand.queueItem.id, { status: 'failed', note: msg.slice(0, 4000), conversationId: id });
          });
          const isInboxCascade = cand.queueItem?.kind === 'inbox_resolved' && !freshTask;
          const isTransient = /Qwen local ocupado|Limite de etapas|Tempo limite|Ollama indisponível|Ollama HTTP|aborted due to timeout|timed?\s*out|ECONNREFUSED|ECONNRESET|ETIMEDOUT|fetch failed|socket hang up/i.test(msg);
          await routeOperationalIssueProactively(store, {
            sourceDepartmentId: dept.id,
            sourceTaskId: freshTask?.id ?? null,
            sourceQueueItemId: cand.queueItem?.id ?? null,
            title: `${selectedExecutor} interrompido em ${freshTask?.id ?? cand.queueItem?.id ?? dept.id}`,
            summary: msg.slice(0, 1000),
            category: isTransient ? 'executor_infra' : undefined,
            createTask: !isInboxCascade && !isTransient,
          });
          return action('failed', msg, id);
        }
      });
      return result ?? action('deferred_local', 'Outro agente local está em execução.');
    };
    const dispatchParallel = (reason: string, executor: 'ollama' | 'codex') => {
      parallelLocal.push(dispatchLocal(reason, executor).catch((err: unknown) => ({
        departmentId: dept.id, taskId: cand.task?.id ?? null, queueItemId: cand.queueItem?.id ?? null,
        model: executor === 'codex' ? 'codex' : localModel, routingSource: executor, estimatedTokensSaved: 0,
        outcome: 'failed', conversationId: null, reason: err instanceof Error ? err.message : String(err),
      })));
    };

    if (dryRun) {
      if (useLocal && needsArchitectBeforeLocal) {
        actions.push(await deferProForArchitect());
        continue;
      }
      actions.push({
        departmentId: dept.id,
        taskId: cand.task?.id ?? null,
        queueItemId: cand.queueItem?.id ?? null,
        model: useLocal ? deptLocalModel : useCodex ? 'codex' : routing.model,
        routingSource: useLocal ? 'ollama' : useCodex ? 'codex' : routing.source,
        estimatedTokensSaved: pruned.estimatedTokensSaved,
        outcome: 'dry_run',
        conversationId: null,
        reason: `${routing.reason} | Contexto podado: ${pruned.selected.length}/${allBlocks.length} blocos (~${pruned.estimatedTokensSaved} tokens economizados).`,
      });
      runningCount += 1;
      continue;
    }

    if (useLocal && needsArchitectBeforeLocal) {
      actions.push(await deferProForArchitect());
      continue;
    }

    if (useLocal) {
      if (isolated || allowCloudParallel) {
        dispatchParallel(localReason, 'ollama');
        runningCount += 1;
        continue;
      }
      actions.push(await dispatchLocal(localReason));
      continue;
    }

    if (useCodex) {
      if (isolated) {
        dispatchParallel(localReason + ' Fallback Codex.', 'codex');
        runningCount += 1;
        continue;
      }
      actions.push(await dispatchLocal(localReason + ' Fallback Codex.', 'codex'));
      continue;
    }

    if (!effectiveConversationClient || (isolated && !allowCloudDespiteWorktree)) {
      actions.push({
        departmentId: dept.id,
        taskId: cand.task?.id ?? null,
        queueItemId: cand.queueItem?.id ?? null,
        model: routing.model,
        routingSource: routing.source,
        estimatedTokensSaved: pruned.estimatedTokensSaved,
        outcome: 'deferred_no_ls',
        conversationId: null,
        reason: isolated ? 'Worktree exige executor local disponível.' : 'ANTIGRAVITY_LS_ADDRESS / ANTIGRAVITY_CSRF_TOKEN ausentes neste shell; aguardando ciclo via /automation.',
      });
      continue;
    }

    try {
      const convTitle = cand.task
        ? `[${dept.agentName}] ${cand.task.id}: ${cand.task.title}`
        : `[${dept.agentName}] ${cand.queueItem?.id ?? 'Diretiva'}`;

      const convId = await effectiveConversationClient.createConversation({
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
      if (stopOnQuota && isQuotaExceeded(msg)) {
        primaryQuotaReached = true;
        if (!dryRun) {
          await markGeminiQuotaExhausted(store.repoRoot, msg).catch(() => {});
          await store.setStudioPaused(true).catch(() => {});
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
          reason: `Agência pausada: cota do Gemini esgotada (${msg.slice(0, 180)}).`,
        });
        break;
      }
      if ((localEnabled || codexEnabled) && isQuotaExceeded(msg)) {
        primaryQuotaReached = true;
        if (!dryRun) {
          await markGeminiQuotaExhausted(store.repoRoot, msg).catch(() => {});
        }
        actions.push(await dispatchLocal('Cota do executor principal esgotada: ' + msg, codexEnabled ? 'codex' : 'ollama'));
        continue;
      }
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

  if (parallelLocal.length) actions.push(...await Promise.all(parallelLocal));
  if (planning) await planning;
  if (!dryRun) await writeStudio(() => store.recordCronosCycle(ranAt, reviewedTasks, actions.length));
  return {
    ranAt,
    paused: false,
    activeCount: runningCount,
    stalledEscalations,
    actions,
    jevTelemetry: jev.getTelemetry(),
    reviewedTasks,
    errorQueue,
  };
}

export async function runConfiguredCronosCycle(options: {
  store: StudioStore;
  jev: JevClient;
  dryRun?: boolean;
  departmentId?: DepartmentId;
  maxConcurrent?: number;
  staleMinutes?: number;
  localModeOverride?: 'auto' | 'prefer' | 'off';
  codexOff?: boolean;
}): Promise<CronosCycleReport> {
  const { store, jev, dryRun = false, departmentId } = options;
  const runtimeCfg = await readAgencyRuntimeConfig(store.repoRoot);
  const deepseekFallbackActive = isDeepSeekFallbackActive(runtimeCfg);
  const conversationClient = deepseekFallbackActive
    ? null
    : createAntigravityConversationClient({
        lsAddress: process.env.ANTIGRAVITY_LS_ADDRESS,
        csrfToken: process.env.ANTIGRAVITY_CSRF_TOKEN,
      });
  const localModel =
    runtimeCfg.deepseekModel ||
    process.env.DEEPSEEK_MODEL?.trim() ||
    process.env.OLLAMA_MODEL?.trim() ||
    DEFAULT_DEEPSEEK_MODEL;
  const localBaseUrl = process.env.OLLAMA_BASE_URL?.trim() || 'http://127.0.0.1:11434';
  const geminiCliEnabled =
    runtimeCfg.aiMode !== 'deepseek_only' &&
    (process.env.GEMINI_CLI === '1' || process.env.GEMINI_CLI?.trim().toLowerCase() === 'on');
  const stopOnQuota =
    geminiCliEnabled && process.env.GEMINI_STOP_ON_QUOTA !== '0';
  const codexEnabled =
    !geminiCliEnabled &&
    !options.codexOff &&
    runtimeCfg.aiMode !== 'deepseek_only' &&
    process.env.CODEX_FALLBACK !== 'off';
  const primaryCliEnabled = geminiCliEnabled || codexEnabled;
  const primaryCliAgent = geminiCliEnabled ? runGeminiAgent : codexEnabled ? runCodexAgent : undefined;
  const primaryCliReady = geminiCliEnabled
    ? () => ensureGeminiReady()
    : codexEnabled
      ? () => ensureCodexReady()
      : undefined;
  const mode = options.localModeOverride ?? (process.env.CRONOS_LOCAL_MODE || 'auto');
  if (mode !== 'auto' && mode !== 'prefer' && mode !== 'off') {
    throw new Error('CRONOS_LOCAL_MODE deve ser auto, prefer ou off.');
  }
  const autonomyMode = process.env.CRONOS_AUTONOMY?.trim().toLowerCase() || '';
  if (!['', 'off', 'on', 'local'].includes(autonomyMode)) {
    throw new Error('CRONOS_AUTONOMY deve ser off, on ou local.');
  }
  const localConsultant = autonomyMode === 'local' || deepseekFallbackActive;
  const consultantModel =
    process.env.OLLAMA_CONSULTANT_MODEL?.trim() ||
    runtimeCfg.deepseekModel ||
    DEFAULT_DEEPSEEK_MODEL;
  const localConsultFn: StudioConsultant = (opts) =>
    runOllamaConsultant({ ...opts, model: consultantModel, baseUrl: localBaseUrl });
  const consultFn: StudioConsultant | undefined =
    autonomyMode === 'off'
      ? undefined
      : localConsultant
        ? localConsultFn
        : primaryCliEnabled && primaryCliAgent
          ? async (opts) => {
              try {
                return await primaryCliAgent(opts);
              } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                if (stopOnQuota && isQuotaExceeded(msg)) {
                  await markGeminiQuotaExhausted(store.repoRoot, msg).catch(() => {});
                  await store.setStudioPaused(true).catch(() => {});
                  throw err;
                }
                if (isQuotaExceeded(msg) || /indisponível|login|bloqueado/i.test(msg)) {
                  return localConsultFn(opts);
                }
                throw err;
              }
            }
          : localConsultFn;

  return runCronosDispatchCycle({
    store,
    jev,
    conversationClient,
    dryRun,
    maxConcurrent: options.maxConcurrent ?? (Number(process.env.CRONOS_MAX_CONCURRENT ?? '3') || 3),
    staleMinutes: options.staleMinutes ?? (Number(process.env.CRONOS_STALE_MINUTES ?? '30') || 30),
    projectId: process.env.ANTIGRAVITY_PROJECT_ID,
    localAgent: runOllamaAgent,
    localReady: async () => {
      if (resolveCloudDeepSeekProviders().length > 0) return;
      try {
        await ensureOllamaModel(localModel, localBaseUrl);
      } catch (err) {
        const installed = await listInstalledOllamaModels(localBaseUrl);
        if (installed.length === 0) throw err;
      }
    },
    localModel,
    localBaseUrl,
    localMode: mode,
    codexAgent: primaryCliAgent,
    codexReady: primaryCliReady,
    stopOnQuota,
    departmentId,
    worktreeMode: process.env.CRONOS_WORKTREES === '1',
    consult: consultFn,
    localConsultant,
  });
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
  const codexOff = process.argv.includes('--codex-off');
  const localModeOverride = process.argv.includes('--local-off')
    ? 'off'
    : process.argv.includes('--local')
      ? 'prefer'
      : undefined;
  const departmentArg = process.argv.find((arg) => arg.startsWith('--department='))?.slice('--department='.length);
  const departments = (await store.readOrgChart()).departments;
  if (departmentArg && !departments.some((dept) => dept.id === departmentArg)) throw new Error(`Departamento desconhecido: ${departmentArg}`);
  const departmentId = departments.find((dept) => dept.id === departmentArg)?.id;

  const report = await runConfiguredCronosCycle({
    store,
    jev,
    dryRun,
    maxConcurrent: cfg.cronosMaxConcurrent,
    staleMinutes: cfg.cronosStaleMinutes,
    departmentId,
    localModeOverride,
    codexOff,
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
  const run = async () => {
    if (!process.argv.includes('--watch')) return runCli();
    loadConfig();
    const interval = Number(process.env.CRONOS_INTERVAL_SECONDS ?? 180);
    if (!Number.isInteger(interval) || interval < 30) throw new Error('CRONOS_INTERVAL_SECONDS deve ser inteiro de pelo menos 30.');
    let failures = 0;
    const baseDelayMs = interval * 1000;
    const maxBackoffMs = Math.max(baseDelayMs, 5 * 60 * 1000);
    while (true) {
      let nextDelayMs = baseDelayMs;
      try {
        await runCli();
        failures = 0;
      } catch (err) {
        failures += 1;
        nextDelayMs = Math.min(maxBackoffMs, baseDelayMs * Math.pow(2, Math.min(failures - 1, 4)));
        console.error(
          `[cronos] Ciclo falhou (tentativa ${failures}, próximo retry em ${Math.round(nextDelayMs / 1000)}s):`,
          err instanceof Error ? `${err.name}: ${err.message}` : err,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, nextDelayMs));
    }
  };
  run().catch((err) => {
    console.error('[cronos] Erro fatal:', err);
    process.exit(1);
  });
}
