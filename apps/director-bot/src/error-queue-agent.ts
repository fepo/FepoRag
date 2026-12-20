import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  StudioStore,
  type AgentMessage,
  type DepartmentId,
  type DispatchQueueItem,
  type StudioTask,
} from '../../../packages/studio-core/dist/src/index.js';
import { inferTechnicalOwner } from '../../../packages/studio-jev/dist/src/index.js';
import {
  isTransientLocalInfraError,
  routeOperationalIssueProactively,
} from './proactive-remediation.js';

export type ErrorQueueActionKind =
  | 'retried'
  | 'skipped_done'
  | 'skipped_progressed'
  | 'skipped_exhausted'
  | 'skipped_conflict'
  | 'rerouted_owner'
  | 'skipped_stale'
  | 'resolved_message';

export interface ErrorQueueAction {
  targetType: 'dispatch_item' | 'agent_message';
  id: string;
  taskId: string | null;
  departmentId: DepartmentId;
  action: ErrorQueueActionKind;
  reason: string;
  ownerDepartmentId?: DepartmentId;
}

export interface ErrorQueueReport {
  ranAt: string;
  dryRun: boolean;
  scannedFailedItems: number;
  scannedOpenEscalations: number;
  retried: number;
  skipped: number;
  rerouted: number;
  resolvedMessages: number;
  actions: ErrorQueueAction[];
}

export interface ErrorQueueAgentOptions {
  store: StudioStore;
  dryRun?: boolean;
  maxRetries?: number;
  staleHours?: number;
  departmentId?: DepartmentId;
  now?: Date;
}

const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_STALE_HOURS = 24;

const RETRY_TAG_RE = /\[auto-retry:(\d+)(?:\/\d+)?\]/i;
const WORKTREE_CONFLICT_RE = /conflito na integra[cç][aã]o/i;
const RESTRICTED_OR_MISSING_RE =
  /[aá]rea restrita|n[aã]o posso edit[aá]-lo|n[aã]o encontrado em|outros departamentos|erros de tipo em/i;
const TRANSIENT_ERROR_RE =
  /limite de etapas|enotcached|depend[eê]ncias offline|timeout|timed out|aborted|qwen local ocupado|ocupado no momento|econnrefused|fetch failed|processo local encerrou/i;

function parseRetryCount(note: string | null | undefined): number {
  if (!note) return 0;
  const match = note.match(RETRY_TAG_RE);
  return match ? Number(match[1]) || 0 : 0;
}

function stripRetryTag(note: string): string {
  return note.replace(RETRY_TAG_RE, '').replace(/\s+/g, ' ').trim();
}

function isOlderThanHours(isoDate: string | null | undefined, nowMs: number, hours: number): boolean {
  if (!isoDate) return false;
  const ts = Date.parse(isoDate);
  if (Number.isNaN(ts)) return false;
  return nowMs - ts >= hours * 60 * 60 * 1000;
}

function extractWorktreePath(note: string): string | null {
  const match = note.match(/worktree preservada em\s+([^.\r\n]+)/i);
  return match?.[1] ? match[1].trim() : null;
}

function classifyFailedItem(params: {
  item: DispatchQueueItem;
  task: StudioTask | null;
  maxRetries: number;
  staleHours: number;
  nowMs: number;
}): {
  action: ErrorQueueActionKind;
  reason: string;
  ownerDepartmentId?: DepartmentId;
  nextRetry?: number;
} {
  const { item, task, maxRetries, staleHours, nowMs } = params;
  const note = (item.note ?? '').trim();
  const combined = `${item.summary}\n${note}`;
  const retryCount = parseRetryCount(note);
  const isStale = isOlderThanHours(item.createdAt, nowMs, staleHours);

  // 1. Task already completed or no longer blocked
  if (item.taskId && task?.status === 'done') {
    return {
      action: 'skipped_done',
      reason: `Tarefa ${item.taskId} já concluída.`,
    };
  }

  // 2. Task already progressed to review or active execution
  if (item.taskId && task && (task.status === 'review' || task.status === 'in_progress')) {
    return {
      action: 'skipped_progressed',
      reason: `Tarefa ${item.taskId} já está em ${task.status}; falha anterior superada.`,
    };
  }

  // 3. Worktree integration conflict — never blind-retry
  if (WORKTREE_CONFLICT_RE.test(note)) {
    const wt = extractWorktreePath(note);
    const owner = inferTechnicalOwner(combined, item.departmentId);
    return {
      action: 'skipped_conflict',
      ownerDepartmentId: owner,
      reason: wt
        ? `Conflito de integração isolado (worktree preservada em ${wt}). Encaminhado para ${owner}.`
        : `Conflito de integração isolado. Encaminhado para ${owner}.`,
    };
  }

  // 4. Error belongs to another department's owned files / restricted area
  if (RESTRICTED_OR_MISSING_RE.test(note)) {
    const inferredOwner = inferTechnicalOwner(combined, item.departmentId);
    if (inferredOwner !== item.departmentId) {
      return {
        action: 'rerouted_owner',
        ownerDepartmentId: inferredOwner,
        reason: `Arquivo/escopo pertence a ${inferredOwner}, não a ${item.departmentId}.`,
      };
    }
  }

  // 5. Generic notification / resolved inbox item that failed — never block automations
  if (item.kind === 'inbox_resolved' && !item.taskId) {
    return {
      action: 'skipped_stale',
      reason: 'Decisão de Inbox já registrada; item de notificação encerrado para não travar a fila.',
    };
  }

  // 6. Transient infra / timeout / step-limit / offline npm errors
  const isTransient = TRANSIENT_ERROR_RE.test(note) || isTransientLocalInfraError(note);
  if (isTransient) {
    // Only auto-retry items tied to an active backlog task (or very fresh directives)
    if (item.taskId && task && task.status === 'backlog') {
      if (retryCount < maxRetries) {
        const nextRetry = retryCount + 1;
        return {
          action: 'retried',
          nextRetry,
          reason: `Falha transitória detectada; reagendada automaticamente (${nextRetry}/${maxRetries}).`,
        };
      }
      return {
        action: 'skipped_exhausted',
        reason: `Limite de retentativas automáticas atingido (${retryCount}/${maxRetries}) para ${item.taskId}.`,
      };
    }

    if (item.taskId && !task) {
      return {
        action: 'skipped_stale',
        reason: `Tarefa ${item.taskId} não existe mais no quadro.`,
      };
    }

    // No taskId (director_directive, etc.)
    if (!isStale && retryCount < 1 && item.kind === 'director_directive') {
      return {
        action: 'retried',
        nextRetry: retryCount + 1,
        reason: 'Diretiva recente falhou por erro transitório; reagendada automaticamente (1/1).',
      };
    }
    return {
      action: 'skipped_stale',
      reason: isStale
        ? `Falha transitória antiga (>${staleHours}h) sem tarefa pendente; encerrada para destravar a fila.`
        : `Falha transitória sem tarefa pendente (${retryCount}/${maxRetries} tentativas).`,
    };
  }

  // 7. AutoFix task that failed on a missing/stale target or non-transient error
  if (item.taskId?.startsWith('FIX-') && isStale) {
    return {
      action: 'skipped_exhausted',
      reason: `AutoFix ${item.taskId} antigo sem resolução automática; encerrado para evitar loop.`,
    };
  }

  // 8. Remaining stale non-task failures
  if (!item.taskId && isStale) {
    return {
      action: 'skipped_stale',
      reason: `Erro operacional antigo (>${staleHours}h) sem tarefa vinculada; arquivado para limpar a fila.`,
    };
  }

  // 9. Remaining non-transient failure on a specific backlog task — route to owner once and skip failed queue entry
  const owner = inferTechnicalOwner(combined, item.departmentId);
  return {
    action: 'rerouted_owner',
    ownerDepartmentId: owner,
    reason: `Erro não transitório encaminhado de forma coerente para ${owner} sem travar o despacho.`,
  };
}

function escalationDedupeKey(msg: AgentMessage): string {
  const normTitle = msg.title
    .replace(/\b(?:DSP|INB|SHW|TSK)-\d+\b/gi, 'ID')
    .replace(/\bFIX-[A-Z]+-[A-F0-9]+\b/gi, 'FIX')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  return `${msg.to}|${msg.taskId ?? '-'}|${normTitle}`;
}

/**
 * Tier 0 Error Queue Resolver Agent.
 * Inspects failed dispatch-queue items and open tech_escalation messages,
 * retrying safe transient failures, rerouting misplaced errors to their real
 * owner, and closing resolved/stale entries so automations keep flowing.
 */
export async function runErrorQueueAgent(
  options: ErrorQueueAgentOptions,
): Promise<ErrorQueueReport> {
  const {
    store,
    dryRun = false,
    maxRetries = DEFAULT_MAX_RETRIES,
    staleHours = DEFAULT_STALE_HOURS,
    departmentId,
    now = new Date(),
  } = options;
  const ranAt = now.toISOString();
  const nowMs = now.getTime();

  const [queue, tasks, messages] = await Promise.all([
    store.readDispatchQueue(),
    store.readTasks(),
    store.readAgentMessages(),
  ]);

  const taskById = new Map(tasks.map((task) => [task.id, task]));
  const failedItems = queue.items.filter(
    (item) => item.status === 'failed' && (!departmentId || item.departmentId === departmentId),
  );
  const openEscalations = messages.filter(
    (msg) =>
      msg.kind === 'tech_escalation' &&
      msg.status !== 'resolved' &&
      (!departmentId || msg.to === departmentId),
  );

  const actions: ErrorQueueAction[] = [];
  let retried = 0;
  let skipped = 0;
  let rerouted = 0;
  let resolvedMessages = 0;

  for (const item of failedItems) {
    const task = item.taskId ? taskById.get(item.taskId) ?? null : null;
    const decision = classifyFailedItem({ item, task, maxRetries, staleHours, nowMs });

    actions.push({
      targetType: 'dispatch_item',
      id: item.id,
      taskId: item.taskId ?? null,
      departmentId: item.departmentId,
      action: decision.action,
      reason: decision.reason,
      ownerDepartmentId: decision.ownerDepartmentId,
    });

    if (decision.action === 'retried') {
      retried += 1;
      if (!dryRun) {
        const cleanPrev = stripRetryTag(item.note ?? '');
        const tag = `[auto-retry:${decision.nextRetry}/${maxRetries}]`;
        const nextNote = cleanPrev ? `${tag} ${cleanPrev}`.slice(0, 480) : tag;
        await store.updateDispatchItem(item.id, {
          status: 'pending',
          dispatchedAt: null,
          conversationId: null,
          note: nextNote,
        });
      }
      continue;
    }

    if (decision.action === 'rerouted_owner') {
      rerouted += 1;
      if (!dryRun) {
        await store.updateDispatchItem(item.id, {
          status: 'skipped',
          note: `[AutoErro] ${decision.reason}`.slice(0, 480),
        });
        await routeOperationalIssueProactively(store, {
          sourceDepartmentId: item.departmentId,
          sourceTaskId: item.taskId,
          sourceQueueItemId: item.id,
          title: item.summary.slice(0, 120),
          summary: `${item.note ?? item.summary}`,
          preferredOwner: decision.ownerDepartmentId ?? 'tech-lead',
          createTask: false,
        });
      }
      continue;
    }

    skipped += 1;
    if (!dryRun) {
      await store.updateDispatchItem(item.id, {
        status: 'skipped',
        note: `[AutoErro] ${decision.reason}`.slice(0, 480),
      });
      if (decision.action === 'skipped_conflict') {
        await routeOperationalIssueProactively(store, {
          sourceDepartmentId: item.departmentId,
          sourceTaskId: item.taskId,
          sourceQueueItemId: item.id,
          title: `Conflito de integração em ${item.taskId ?? item.id}`,
          summary: item.note ?? item.summary,
          preferredOwner: decision.ownerDepartmentId ?? 'tech-lead',
          createTask: false,
        });
      }
    }
  }

  // Clean up duplicate / resolved / stale tech_escalation messages
  const seenEscalations = new Set<string>();
  const newestFirst = [...openEscalations].sort((a, b) =>
    (b.createdAt ?? '').localeCompare(a.createdAt ?? ''),
  );

  for (const msg of newestFirst) {
    const task = msg.taskId ? taskById.get(msg.taskId) ?? null : null;
    const key = escalationDedupeKey(msg);
    let resolveReason: string | null = null;

    if (msg.taskId && task?.status === 'done') {
      resolveReason = `Encerrado automaticamente: tarefa ${msg.taskId} concluída.`;
    } else if (seenEscalations.has(key)) {
      resolveReason = 'Encerrado automaticamente: escalada duplicada de um aviso mais recente.';
    } else if (
      isTransientLocalInfraError(`${msg.title}\n${msg.body}`) &&
      isOlderThanHours(msg.createdAt, nowMs, staleHours)
    ) {
      resolveReason = `Encerrado automaticamente: incidente transitório antigo (>${staleHours}h).`;
    } else if (
      msg.taskId?.startsWith('FIX-') &&
      !task
    ) {
      resolveReason = `Encerrado automaticamente: tarefa ${msg.taskId} não existe mais no quadro.`;
    }

    seenEscalations.add(key);
    if (!resolveReason) continue;

    resolvedMessages += 1;
    actions.push({
      targetType: 'agent_message',
      id: msg.id,
      taskId: msg.taskId ?? null,
      departmentId: msg.to,
      action: 'resolved_message',
      reason: resolveReason,
    });

    if (!dryRun) {
      await store.resolveAgentMessage({
        id: msg.id,
        reply: resolveReason,
      }).catch(() => {});
    }
  }

  if (!dryRun && (retried > 0 || skipped > 0 || rerouted > 0 || resolvedMessages > 0)) {
    await store
      .logLearning({
        departmentId: 'ops-watcher',
        memoryNote: `[AutoErro ${ranAt}] Fila verificada: ${retried} reagendado(s), ${skipped} encerrado(s), ${rerouted} reroteado(s), ${resolvedMessages} escalada(s) limpa(s).`,
      })
      .catch(() => {});
  }

  return {
    ranAt,
    dryRun,
    scannedFailedItems: failedItems.length,
    scannedOpenEscalations: openEscalations.length,
    retried,
    skipped,
    rerouted,
    resolvedMessages,
    actions,
  };
}

async function runCli(): Promise<void> {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const json = args.includes('--json');
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  const store = new StudioStore(repoRoot);
  const report = await runErrorQueueAgent({ store, dryRun });

  if (json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(
    `[AutoErro]${dryRun ? ' (dry-run)' : ''} falhas=${report.scannedFailedItems} escaladas=${report.scannedOpenEscalations} -> reagendados=${report.retried}, encerrados=${report.skipped}, reroteados=${report.rerouted}, msgs_limpas=${report.resolvedMessages}`,
  );
  for (const action of report.actions) {
    console.log(`  - ${action.id} (${action.action}): ${action.reason}`);
  }
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  runCli().catch((err) => {
    console.error('[AutoErro] Falha ao executar agente da fila de erros:', err);
    process.exitCode = 1;
  });
}
