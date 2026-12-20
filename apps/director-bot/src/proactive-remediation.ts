import { createHash } from 'node:crypto';
import type {
  DepartmentId,
  InboxItem,
  StudioStore,
  TaskCheck,
} from '../../../packages/studio-core/dist/src/index.js';
import {
  inferTechnicalOwner,
  type InboxTriageCategory,
  type InboxTriageDecision,
} from '../../../packages/studio-jev/dist/src/index.js';

const SHORT_DEPT: Record<DepartmentId, string> = {
  'tech-lead': 'TL',
  'core-engineer': 'CE',
  'art-tech': 'AT',
  'pixel-artist': 'PA',
  'ui-designer': 'UI',
  'audio-designer': 'AU',
  'game-designer': 'GD',
  'item-designer': 'ID',
  'world-builder': 'WB',
  'qa-engineer': 'QA',
  'ops-watcher': 'OP',
  'repo-auditor': 'RA',
  'ux-reviewer': 'UX',
  playtester: 'PT',
};

const TRANSIENT_LOCAL_INFRA_RE =
  /timeout|timed out|aborted|http\s*400|limite de etapas|processo local encerrou|value looks like object|(?:qwen|ollama|gpu|slot\s+local|servidor)\s+[^.\n]{0,24}ocupado|ocupado\s+no\s+momento|econnrefused|econnreset|etimedout|socket hang up|enotcached|fetch failed/i;

export function isTransientLocalInfraError(text: string): boolean {
  return TRANSIENT_LOCAL_INFRA_RE.test(text);
}

const MAX_OPEN_FIX_TASKS = 3;

export function checksForDepartment(departmentId: DepartmentId): TaskCheck[] {
  if (departmentId === 'game-designer' || departmentId === 'world-builder') return ['validate:content', 'test'];
  if (departmentId === 'item-designer') return ['validate:content', 'typecheck', 'test'];
  if (departmentId === 'playtester') return ['playtest', 'typecheck'];
  if (departmentId === 'qa-engineer') return ['qa', 'typecheck'];
  return ['typecheck', 'test'];
}

function normalizeCause(text: string): string {
  return text
    .replace(/feporag-task-[a-z0-9_-]+/gi, 'feporag-task')
    .replace(/[a-z]:\\[^\s'"]*npm-cache[^\s'"]*/gi, 'npm-log')
    .replace(/\b(?:DSP|INB|SHW|TSK)-\d+\b/gi, 'ID')
    .replace(/\bM\d+-\d+\b/gi, 'ID')
    .replace(/\bFIX-[A-Z]+-[A-F0-9]+\b/gi, 'FIX')
    .replace(/\bAUT-[a-f0-9-]+/gi, 'AUT')
    .replace(/\b\d{4}-\d{2}-\d{2}T[\d:.]+Z\b/g, 'TS')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .slice(0, 260);
}

export interface OperationalIssueInput {
  sourceDepartmentId: DepartmentId;
  sourceTaskId?: string | null;
  sourceQueueItemId?: string | null;
  title: string;
  summary: string;
  preferredOwner?: DepartmentId;
  category?: InboxTriageCategory;
  createTask?: boolean;
}

export interface OperationalIssueResult {
  ownerDepartmentId: DepartmentId;
  action: 'created_task' | 'deduplicated' | 'logged_only';
  taskId: string | null;
}

/**
 * Routes an operational/technical error directly to the owning studio department
 * without interrupting the human Game Director on Telegram or Inbox.
 */
export async function routeOperationalIssueProactively(
  store: StudioStore,
  input: OperationalIssueInput,
): Promise<OperationalIssueResult> {
  const combined = `${input.title}\n${input.summary}`;
  const isTransientInfra =
    input.category === 'executor_infra' || isTransientLocalInfraError(combined);
  const ownerDepartmentId =
    input.preferredOwner ??
    inferTechnicalOwner(combined, 'tech-lead');
  const logDept: DepartmentId =
    isTransientInfra ? 'ops-watcher' : ownerDepartmentId;

  const shortSummary = input.summary.replace(/\s+/g, ' ').trim().slice(0, 350);
  const originRef = [input.sourceTaskId, input.sourceQueueItemId, input.sourceDepartmentId]
    .filter(Boolean)
    .join(' / ');

  await store
    .logLearning({
      departmentId: logDept,
      memoryNote: `[AutoTriagem ${originRef}] ${input.title}: ${shortSummary}`.slice(0, 420),
    })
    .catch(() => {});

  const postEscalation = async (linkedTaskId: string | null) => {
    const fromDept: DepartmentId =
      input.sourceDepartmentId !== ownerDepartmentId
        ? input.sourceDepartmentId
        : ownerDepartmentId !== 'ops-watcher'
          ? 'ops-watcher'
          : 'tech-lead';
    if (fromDept === ownerDepartmentId) return;
    const escalationTitle = input.title.slice(0, 140);
    const existingMessages = await store.readAgentMessages().catch(() => []);
    const duplicateOpen = existingMessages.some(
      (m) =>
        m.status === 'open' &&
        m.kind === 'tech_escalation' &&
        m.to === ownerDepartmentId &&
        m.title === escalationTitle &&
        (m.taskId ?? null) === linkedTaskId,
    );
    if (duplicateOpen) return;
    await store
      .postAgentMessage({
        from: fromDept,
        to: ownerDepartmentId,
        kind: 'tech_escalation',
        taskId: linkedTaskId,
        title: escalationTitle,
        body: shortSummary,
      })
      .catch(() => {});
  };

  if (input.createTask === false || isTransientInfra) {
    await postEscalation(input.sourceTaskId ?? null);
    return { ownerDepartmentId, action: 'logged_only', taskId: null };
  }

  // Never spawn a remediation task for another remediation task (anti-loop guard)
  if (input.sourceTaskId?.startsWith('FIX-')) {
    await postEscalation(input.sourceTaskId);
    return { ownerDepartmentId, action: 'logged_only', taskId: null };
  }

  const normalized = normalizeCause(`${input.title}|${input.summary}`);
  const digest = createHash('sha256')
    .update(`${ownerDepartmentId}|${normalized}`)
    .digest('hex')
    .slice(0, 6)
    .toUpperCase();
  const taskId = `FIX-${SHORT_DEPT[ownerDepartmentId]}-${digest}`;

  const [tasks, org] = await Promise.all([store.readTasks(), store.readOrgChart()]);
  const existing = tasks.find((task) => task.id === taskId && task.status !== 'done');
  if (existing) {
    await postEscalation(existing.id);
    return { ownerDepartmentId, action: 'deduplicated', taskId: existing.id };
  }

  const openFixCount = tasks.filter(
    (task) => task.id.startsWith('FIX-') && task.status !== 'done',
  ).length;
  if (openFixCount >= MAX_OPEN_FIX_TASKS) {
    await postEscalation(input.sourceTaskId ?? null);
    return { ownerDepartmentId, action: 'logged_only', taskId: null };
  }

  const cleanTitle = input.title
    .replace(/^\[(Executor|Cronos|Skills|Handoff|Autonomia|Revisão)\]\s*/i, '')
    .trim();
  const description = [
    `Origem: ${originRef || input.sourceDepartmentId}`,
    `Detalhe: ${input.summary.replace(/\s+/g, ' ').trim()}`,
  ]
    .join('\n')
    .slice(0, 1000);

  const created = await store.upsertTask({
    id: taskId,
    title: `[AutoFix] ${cleanTitle}`.slice(0, 110),
    departmentId: ownerDepartmentId,
    parentAgentId: ownerDepartmentId === 'tech-lead' ? 'ops-watcher' : 'tech-lead',
    milestone: org.currentMilestone,
    status: 'backlog',
    priority: 'high',
    acceptedByDirector: true,
    description,
    acceptanceCriteria: [
      'Causa raiz corrigida sem intervenção manual da Diretoria',
      'Verificações técnicas do projeto passam sem erros',
    ],
    reviewPolicy: 'technical',
    verificationChecks: checksForDepartment(ownerDepartmentId),
  });

  await store.enqueueDispatch({
    kind: 'task_created',
    departmentId: ownerDepartmentId,
    taskId: created.id,
    summary: created.title,
  });

  await postEscalation(created.id);
  return { ownerDepartmentId, action: 'created_task', taskId: created.id };
}

/**
 * Resolves a mistakenly posted operational Inbox item without creating an inbox_resolved
 * dispatch cascade, and forwards the issue proactively to the owning department.
 */
export async function routeInboxItemToAgent(
  store: StudioStore,
  item: InboxItem,
  triage: InboxTriageDecision,
): Promise<OperationalIssueResult> {
  await store.resolveInboxItem({
    id: item.id,
    decision: 'answered',
    reply: `Triado automaticamente para correção proativa por ${triage.ownerDepartmentId} (${triage.reason}).`,
    enqueueDispatch: false,
  });

  return routeOperationalIssueProactively(store, {
    sourceDepartmentId: item.departmentId,
    title: item.title,
    summary: item.summary,
    preferredOwner: triage.ownerDepartmentId,
    category: triage.category,
    createTask: triage.shouldCreateTask,
  });
}
