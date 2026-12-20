import { VALID_DEPARTMENTS, loadTaskSkillContext, validateSkillIds, withStudioState, type DepartmentId, type TaskCheck, type StudioStore, type StudioTask } from '../../../packages/studio-core/dist/src/index.js';
import { routeOperationalIssueProactively } from './proactive-remediation.js';

const checks: readonly TaskCheck[] = ['typecheck', 'test', 'validate:content', 'qa', 'playtest'];

export interface TaskHandoff {
  departmentId: DepartmentId;
  title: string;
  description: string;
  acceptanceCriteria: string[];
  skillIds: string[];
  verificationChecks: TaskCheck[];
}

export function parseTaskHandoffs(summary: string, source: StudioTask): { summary: string; handoffs: TaskHandoff[] } {
  const handoffsAllowed = Boolean(source.skillIds?.includes('preparar-handoff') || source.autonomy);
  if (!handoffsAllowed) return { summary, handoffs: [] };
  const lines = summary.split(/\r?\n/);
  const marked = lines.filter((line) => line.startsWith('HANDOFF_JSON:'));
  if (!marked.length) return { summary, handoffs: [] };
  if (marked.length > 2) throw new Error('Informe no máximo dois handoffs por entrega.');
  const strings = (v: unknown, max: number, length: number): v is string[] =>
    Array.isArray(v) && v.length <= max && v.every((item) => typeof item === 'string' && item.trim().length > 0 && item.length <= length);
  const handoffs: TaskHandoff[] = [];
  const targets = new Set<string>();
  for (const rawLine of marked) {
    let value: Record<string, unknown>;
    try { value = JSON.parse(rawLine.slice('HANDOFF_JSON:'.length)) as Record<string, unknown>; }
    catch { throw new Error('Handoff com JSON inválido.'); }
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Handoff inválido.');
    if (typeof value.departmentId !== 'string' || !VALID_DEPARTMENTS.includes(value.departmentId as DepartmentId) || value.departmentId === source.departmentId ||
      typeof value.title !== 'string' || !value.title.trim() || value.title.length > 120 ||
      typeof value.description !== 'string' || !value.description.trim() || value.description.length > 1200 ||
      !strings(value.acceptanceCriteria, 3, 300) || !value.acceptanceCriteria.length ||
      !strings(value.skillIds ?? [], 3, 64) || !strings(value.verificationChecks ?? [], 4, 30) ||
      !(value.verificationChecks as string[] | undefined ?? []).every((check) => checks.includes(check as TaskCheck))) {
      throw new Error('Handoff com campos inválidos.');
    }
    if (targets.has(value.departmentId)) throw new Error(`Handoff duplicado para ${value.departmentId}.`);
    targets.add(value.departmentId);
    const skillIds = (value.skillIds ?? []) as string[];
    validateSkillIds(skillIds);
    handoffs.push({
      departmentId: value.departmentId as DepartmentId,
      title: value.title.trim(),
      description: value.description.trim(),
      acceptanceCriteria: value.acceptanceCriteria,
      skillIds,
      verificationChecks: (value.verificationChecks ?? []) as TaskCheck[],
    });
  }
  return {
    summary: lines.filter((line) => !line.startsWith('HANDOFF_JSON:')).join('\n').trim(),
    handoffs,
  };
}

export function parseTaskHandoff(summary: string, source: StudioTask): { summary: string; handoff?: TaskHandoff } {
  const parsed = parseTaskHandoffs(summary, source);
  return { summary: parsed.summary, handoff: parsed.handoffs[0] };
}

export async function publishTaskHandoff(store: StudioStore, source: StudioTask, summary: string, files: string[]): Promise<string> {
  const parsed = parseTaskHandoffs(summary, source);
  if (!parsed.handoffs.length) return parsed.summary;
  if (source.status !== 'done' || !files.length) throw new Error('O handoff exige uma entrega concluída com arquivos registrados.');
  if (source.id.split('-para-').length > 3) throw new Error('A sequência de handoffs precisa de revisão do agente pai.');
  for (const handoff of parsed.handoffs) {
    await loadTaskSkillContext(store.repoRoot, { ...source, skillIds: handoff.skillIds, dependsOn: [] }, []);
    const id = `${source.id}-para-${handoff.departmentId}`;
    const existing = (await store.readTasks()).find((task) => task.id === id);
    if (existing) {
      if (existing.departmentId !== handoff.departmentId || !existing.dependsOn?.includes(source.id)) {
        throw new Error('O ID do handoff já está em uso.');
      }
      continue;
    }
    const technical = source.reviewPolicy === 'technical' && handoff.verificationChecks.length > 0;
    await store.upsertTask({
      id, title: handoff.title, departmentId: handoff.departmentId, parentAgentId: source.departmentId,
      milestone: source.milestone, priority: source.priority, acceptedByDirector: source.acceptedByDirector ?? true,
      dependsOn: [source.id], skillIds: handoff.skillIds,
      description: `${handoff.description}\nOrigem: ${source.id}\nArquivos: ${files.join(', ')}`,
      acceptanceCriteria: handoff.acceptanceCriteria, reviewPolicy: technical ? 'technical' : 'director',
      verificationChecks: technical ? handoff.verificationChecks : [],
    });
  }
  return parsed.summary;
}

export async function publishApprovedTaskHandoffs(store: StudioStore, departmentId?: DepartmentId): Promise<void> {
  const tasks = await store.readTasks();
  for (const task of tasks) {
    if (departmentId && task.departmentId !== departmentId) continue;
    const delivery = task.deliveries?.at(-1);
    const summary = delivery?.execution?.handoffSummary;
    if (task.status !== 'done' || !delivery || !summary) continue;
    let handoffError: string | null = null;
    await withStudioState(store.repoRoot, async () => {
      try {
        await publishTaskHandoff(store, task, summary, delivery.files);
      } catch (err) {
        handoffError = err instanceof Error ? err.message : String(err);
      }
    });
    if (handoffError) {
      await routeOperationalIssueProactively(store, {
        sourceDepartmentId: task.departmentId,
        sourceTaskId: task.id,
        title: `Ajustar handoff em ${task.id}`,
        summary: handoffError,
        preferredOwner: 'tech-lead',
        category: 'workflow_handoff',
        createTask: true,
      });
    }
  }
}
