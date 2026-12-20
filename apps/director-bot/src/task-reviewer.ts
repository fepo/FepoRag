import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { StudioStore, withStudioState, type StudioTask, type TaskAssessment, type TaskCheck, type TaskCheckResult } from '../../../packages/studio-core/dist/src/index.js';
import { withOllamaLease } from './ollama-agent.js';
import { routeOperationalIssueProactively } from './proactive-remediation.js';

const execFileAsync = promisify(execFile);
const allowedChecks: readonly TaskCheck[] = ['typecheck', 'test', 'validate:content', 'qa', 'playtest'];

export async function runTaskCheck(check: TaskCheck, root: string): Promise<TaskCheckResult> {
  if (!allowedChecks.includes(check)) throw new Error('Verificação desconhecida.');
  const started = Date.now();
  const executable = process.platform === 'win32' ? 'cmd.exe' : 'npm';
  const args = process.platform === 'win32' ? ['/d', '/s', '/c', 'npm', 'run', check] : ['run', check];
  try {
    await execFileAsync(executable, args, { cwd: root, timeout: 600000, maxBuffer: 4_000_000, windowsHide: true });
    return { check, exitCode: 0, durationMs: Date.now() - started };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException & { code?: string | number }).code;
    return { check, exitCode: typeof code === 'number' ? code : null, durationMs: Date.now() - started };
  }
}

export async function reviewPendingTasks(
  store: StudioStore,
  runCheck: (check: TaskCheck, root: string) => Promise<TaskCheckResult> = runTaskCheck,
  departmentId?: string,
  assessTask?: (task: StudioTask) => Promise<TaskAssessment>,
): Promise<string[]> {
  const allTasks = await store.readTasks();
  const emptyTechnical = allTasks.filter((task) => task.status === 'review' &&
    task.reviewPolicy === 'technical' && !task.deliveries?.length && (!departmentId || task.departmentId === departmentId));
  const pending = allTasks.filter((task) => task.status === 'review' &&
    task.deliveries?.at(-1) && !task.deliveries.at(-1)?.review && (!departmentId || task.departmentId === departmentId));
  if (!pending.length && !emptyTechnical.length) return [];
  const bounced: string[] = [];
  if (emptyTechnical.length) {
    await withStudioState(store.repoRoot, async () => {
      for (const task of emptyTechnical) {
        await store.upsertTask({
          id: task.id,
          title: task.title,
          departmentId: task.departmentId,
          status: 'backlog',
          ...(task.autonomy ? { autonomousFailure: 'Devolvida ao backlog: tarefa técnica em revisão sem entrega de arquivos.' } : {}),
        });
        bounced.push(task.id);
      }
    });
  }
  if (!pending.length) return bounced;
  const reviewedFromChecks = await withOllamaLease(store.repoRoot, async () => {
    const reviewed: string[] = [];
    for (const candidate of pending.slice(0, 3)) {
      const task = (await store.readTasks()).find((item) => item.id === candidate.id);
      const delivery = task?.deliveries?.at(-1);
      if (!task || task.status !== 'review' || !delivery || delivery.review) continue;
      const checks: TaskCheckResult[] = [];
      if (task.reviewPolicy === 'technical' && task.acceptanceCriteria.length) {
        for (const check of new Set(task.verificationChecks ?? [])) checks.push(await runCheck(check, store.repoRoot));
      }
      let assessment: TaskAssessment | undefined;
      if (task.autonomy && checks.length && checks.every((check) => check.exitCode === 0)) {
        if (!assessTask) continue;
        try { assessment = await assessTask(task); }
        catch (err) {
          console.error('[autonomia] Revisão do Tech Lead indisponível:', err instanceof Error ? err.name : 'erro');
          continue;
        }
      }
      let agentIssue: { reason: string; isConfig: boolean } | null = null;
      await withStudioState(store.repoRoot, async () => {
        const result = await store.reviewTaskDelivery(task.id, delivery.id, checks, assessment);
        const review = result.deliveries?.at(-1)?.review;
        if (review?.outcome === 'director_required') {
          if (task.reviewPolicy === 'director' || assessment?.decision === 'director_required') {
            await store.postInboxItem({ type: 'question', departmentId: task.departmentId, pauseDepartment: false,
              title: `[Revisão] ${task.id} precisa de decisão`, summary: review.reason });
          } else {
            agentIssue = {
              reason: review.reason,
              isConfig: /Faltam política técnica|não informou arquivos/i.test(review.reason),
            };
          }
        }
      });
      if (agentIssue) {
        const issue: { reason: string; isConfig: boolean } = agentIssue;
        await routeOperationalIssueProactively(store, {
          sourceDepartmentId: task.departmentId,
          sourceTaskId: task.id,
          title: `Pendência técnica de revisão em ${task.id}`,
          summary: issue.reason,
          category: issue.isConfig ? 'review_config' : 'code_error',
          createTask: true,
        });
      }
      reviewed.push(task.id);
    }
    return reviewed;
  }) ?? [];
  return [...bounced, ...reviewedFromChecks];
}

const isMainModule =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  const store = new StudioStore(repoRoot);
  reviewPendingTasks(store)
    .then((ids) => {
      console.log(ids.length ? `[reviewer] Processadas: ${ids.join(', ')}` : '[reviewer] Nenhuma tarefa pendente em review.');
    })
    .catch((err) => {
      console.error('[reviewer] Falha:', err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    });
}
