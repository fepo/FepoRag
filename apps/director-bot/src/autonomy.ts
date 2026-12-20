import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { withStudioState, type DepartmentConfig, type DepartmentId, type StudioStore, type StudioTask, type TaskAssessment, type TaskCheck } from '../../../packages/studio-core/dist/src/index.js';
import { isOllamaLeaseActive, type LocalAgentOptions, type LocalAgentResult } from './ollama-agent.js';
import { routeOperationalIssueProactively } from './proactive-remediation.js';

export type StudioConsultant = (options: LocalAgentOptions & { readOnly: true }) => Promise<LocalAgentResult>;

const execFileAsync = promisify(execFile);
const areas: Partial<Record<DepartmentId, string[]>> = {
  'tech-lead': ['packages/shared/src/', 'packages/shared/test/'],
  'core-engineer': ['packages/game-core/'],
  'art-tech': ['apps/client/src/renderer/'],
  'pixel-artist': ['apps/client/src/sprites/', 'apps/client/assets/', 'tools/art/'],
  'ui-designer': ['apps/client/src/ui/', 'apps/client/src/storage/'],
  'audio-designer': ['apps/client/src/audio/'],
  'game-designer': [
    'packages/content/classes.json',
    'packages/content/spells.json',
    'packages/content/monsters.json',
    'packages/content/seals.json',
    'packages/content/houses.json',
  ],
  'item-designer': [
    'packages/content/items.json',
    'apps/client/src/sprites/items/',
    'apps/client/assets/items/',
  ],
  'world-builder': [
    'packages/content/maps.json',
    'packages/content/npcs.json',
    'packages/content/quests.json',
    'packages/content/dialogues.json',
  ],
  'qa-engineer': ['tests/', 'tools/qa/'],
  'playtester': ['tools/playtest/', 'docs/playtests/'],
};
const stateName = 'autonomy-state.json';
const cooldownMs = 30 * 60 * 1000;
const emptyBacklogCooldownMs = 10 * 60 * 1000;
const MAX_OPEN_AUTONOMY_TASKS = 8;
const samples = [
  'packages/game-core/src/simulation/engine.ts', 'packages/game-core/src/simulation/combat-spells.ts',
  'packages/game-core/src/simulation/player-commands.ts', 'packages/game-core/src/simulation/formulas.ts',
  'packages/game-core/src/simulation/engine.test.ts', 'packages/game-core/src/simulation/types.ts',
  'packages/shared/src/protocol.ts', 'packages/shared/src/content-schemas.ts',
  'apps/client/src/renderer/map-builder.ts', 'apps/client/src/renderer/day-night.ts',
  'apps/client/src/renderer/vfx-system.ts', 'apps/client/src/ui/HudOverlay.tsx', 'apps/client/src/ui/hud.css',
  'apps/client/src/audio/audio-manager.ts', 'apps/client/src/sprites/pixel-art-atlas.ts',
  'apps/client/src/sprites/character-sprites.ts', 'apps/client/src/sprites/creature-sprites.ts',
  'apps/client/src/sprites/environment-props.ts',
  'packages/content/maps.json', 'packages/content/monsters.json', 'packages/content/spells.json', 'packages/content/classes.json',
  'tools/qa/balance-report.mjs', 'tools/qa/check-hygiene.mjs',
  'tools/playtest/run-playtest.mjs', 'docs/playtests/latest-report.md',
  'studio/board/roadmap.json',
];

interface PlannedTask {
  departmentId: DepartmentId;
  title: string;
  description: string;
  targetFiles: string[];
  acceptanceCriteria: string[];
  after: number[];
}

interface Plan { tasks: PlannedTask[]; question: string | null }
interface PlanningState { lastAttemptAt: string; leaseUntil: string | null; leaseId: string | null; result: string }

function text(value: unknown, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error('Texto inválido no plano.');
  return value.trim();
}

function matches(file: string, prefix: string): boolean {
  const base = prefix.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const candidate = file.replace(/\\/g, '/').toLowerCase();
  return Boolean(base) && (candidate === base || candidate.startsWith(`${base}/`));
}

export function parseAutonomyPlan(raw: string, departments: DepartmentConfig[], tasks: StudioTask[], dirty: Set<string>, limit = 5): Plan {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const value = JSON.parse(cleaned) as { tasks?: unknown; question?: unknown };
  if (!value || !Array.isArray(value.tasks) || value.tasks.length > limit) throw new Error('Quantidade inválida de tarefas.');
  const usedFiles = new Set(tasks.filter((task) => task.status !== 'done').flatMap((task) => task.autonomy?.targetFiles ?? []).map((file) => file.toLowerCase()));
  const titles = new Set(tasks.map((task) => task.title.trim().toLowerCase()));
  const planned: PlannedTask[] = [];
  const indexMap = new Map<number, number>();
  // Skip individual invalid tasks so one LLM slip does not abort the whole plan.
  for (const [rawIndex, item] of value.tasks.entries()) {
    try {
      if (!item || typeof item !== 'object') throw new Error('Tarefa inválida.');
      const entry = item as Record<string, unknown>;
      const department = departments.find((dept) => dept.id === entry.departmentId);
      if (!department || !areas[department.id]) throw new Error('Departamento fora da autonomia.');
      const title = text(entry.title, 120);
      if (titles.has(title.toLowerCase())) throw new Error('Título de tarefa duplicado.');
      if (!Array.isArray(entry.targetFiles) || !entry.targetFiles.length || entry.targetFiles.length > 8) throw new Error('Informe de 1 a 8 arquivos por tarefa.');
      const stagedFiles: string[] = [];
      for (const file of entry.targetFiles) {
        const name = text(file, 180).replace(/\\/g, '/');
        const parts = name.split('/');
        const lower = name.toLowerCase();
        if (parts.some((part) => !part || part.startsWith('.')) || /(?:^|\/)(?:node_modules|dist|identity\.md|agents\.md)$/i.test(name) ||
            /(?:^|\/)(?:package(?:-lock)?\.json|tsconfig[^/]*\.json)$/i.test(name) ||
            ((department.id === 'game-designer' || department.id === 'world-builder') && !/^packages\/content\/[^/]+\.json$/i.test(name)) ||
            !/\.(?:ts|tsx|css|json|svg|md|mjs|js)$/i.test(name) || /[*?\[\]:]/.test(name) ||
            !areas[department.id]!.some((area) => matches(name, area)) ||
            !department.ownedPaths.some((area) => matches(name, area)) || department.restrictedPaths.some((area) => matches(name, area)) ||
            dirty.has(lower) || usedFiles.has(lower) || stagedFiles.some((f) => f.toLowerCase() === lower)) {
          throw new Error(`Arquivo indisponível para autonomia: ${name}`);
        }
        stagedFiles.push(name);
      }
      if (!Array.isArray(entry.acceptanceCriteria) || !entry.acceptanceCriteria.length || entry.acceptanceCriteria.length > 4) throw new Error('Critérios inválidos.');
      const rawAfter = entry.after ?? [];
      if (!Array.isArray(rawAfter) || new Set(rawAfter).size !== rawAfter.length) throw new Error('Dependências inválidas.');
      const after = rawAfter.map((i: unknown) => {
        if (!Number.isInteger(i) || Number(i) < 0 || Number(i) >= rawIndex) throw new Error('Dependências inválidas.');
        const mapped = indexMap.get(Number(i));
        if (mapped === undefined) throw new Error(`Dependência ignorada: ${i}`);
        return mapped;
      });
      const candidate: PlannedTask = {
        departmentId: department.id,
        title,
        description: text(entry.description, 700),
        targetFiles: stagedFiles,
        acceptanceCriteria: entry.acceptanceCriteria.map((criterion: unknown) => text(criterion, 250)),
        after,
      };
      titles.add(title.toLowerCase());
      for (const file of stagedFiles) usedFiles.add(file.toLowerCase());
      indexMap.set(rawIndex, planned.length);
      planned.push(candidate);
    } catch (err) {
      console.warn(`[autonomia] Tarefa ${rawIndex + 1} ignorada no plano: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const question = typeof value.question === 'string' && value.question.trim() && value.question.length <= 700 ? value.question.trim() : null;
  return { tasks: planned, question };
}

async function dirtyFiles(root: string): Promise<Set<string>> {
  const git = async (args: string[]) => (await execFileAsync('git', ['-C', root, ...args], { maxBuffer: 16_000_000, windowsHide: true })).stdout;
  const [changed, untracked] = await Promise.all([git(['diff', '--name-only', '-z', 'HEAD']), git(['ls-files', '--others', '--exclude-standard', '-z'])]);
  return new Set((changed + untracked).split('\0').filter(Boolean).map((file) => file.replace(/\\/g, '/').toLowerCase()));
}

async function readProjectFile(root: string, file: string): Promise<string | null> {
  return fs.readFile(path.join(root, file), 'utf8').catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return null;
    throw err;
  });
}

export async function planningContext(root: string): Promise<string> {
  const list = await execFileAsync('git', ['-C', root, 'ls-files', '-z', '--', 'docs/0*', 'studio/board/roadmap.json', ...Object.values(areas).flat()],
    { maxBuffer: 16_000_000, windowsHide: true });
  const files = list.stdout.split('\0').filter(Boolean);
  const docs = files.filter((file) => /^docs\/0[0-8]-[^/]+\.md$/i.test(file));
  const excerpts: string[] = [];
  for (const file of [...new Set(['studio/board/roadmap.json', ...docs, ...samples])]) {
    const content = await readProjectFile(root, file);
    if (content === null) continue;
    const excerpt = content.length <= 2200 ? content : content.slice(0, 1500) + '\n[trecho omitido]\n' + content.slice(-600);
    excerpts.push(`--- ${file} ---\n${excerpt}`);
  }
  return `Arquivos disponíveis: ${JSON.stringify(files.slice(0, 180))}\n${excerpts.join('\n')}`;
}

async function reviewContext(root: string, task: StudioTask): Promise<string> {
  const files = task.autonomy!.targetFiles;
  if (files.some((file) => file.split('/').some((part) => !part || part.startsWith('.')) ||
    !/\.(?:ts|tsx|css|json|svg|md|mjs|js)$/i.test(file) ||
    !areas[task.departmentId]?.some((area) => matches(file, area)))) throw new Error('Escopo de revisão inválido.');
  const { stdout: diff } = await execFileAsync('git', ['-C', root, '--literal-pathspecs', 'diff', '--no-ext-diff', 'HEAD', '--', ...files],
    { maxBuffer: 1_000_000, windowsHide: true });
  if (diff.length > 50000) throw new Error('Entrega extensa demais para revisão automática.');
  const contents: string[] = [];
  for (const file of files) {
    const content = await readProjectFile(root, file);
    if (!diff.includes(`b/${file}`) && content !== null) {
      if (content.length > 20000) throw new Error('Arquivo novo extenso demais para revisão automática.');
      contents.push(`--- ${file} ---\n${content}`);
    }
  }
  return `Diferenças desde HEAD:\n${diff}\nArquivos novos ou sem diferença registrada:\n${contents.join('\n')}`;
}

export async function autonomousFilesClean(root: string, files: string[]): Promise<boolean> {
  const dirty = await dirtyFiles(root);
  return files.every((file) => !dirty.has(file.toLowerCase()));
}

export async function recoverInterruptedAutonomy(store: StudioStore, staleMinutes = 30, now = Date.now()): Promise<void> {
  const root = store.repoRoot;
  const tasks = (await store.readTasks()).filter((task) => task.autonomy && task.status === 'in_progress' &&
    now - Date.parse(task.lastHeartbeatAt ?? task.updatedAt ?? '') >= Math.max(30, staleMinutes) * 60000);
  for (const candidate of tasks) {
    if (await isOllamaLeaseActive(root) || await isOllamaLeaseActive(path.join(root, '.task-worker', candidate.departmentId))) continue;
    let escalation: { departmentId: DepartmentId; taskId: string; reason: string } | null = null;
    await withStudioState(root, async () => {
      const task = (await store.readTasks()).find((item) => item.id === candidate.id);
      if (!task?.autonomy || task.status !== 'in_progress' || task.lastHeartbeatAt !== candidate.lastHeartbeatAt) return;
      const clean = await autonomousFilesClean(root, task.autonomy.targetFiles).catch(() => false);
      const retry = clean && (task.autonomousAttempts ?? 0) < 3;
      const reason = 'Execução interrompida. ' + (clean ? 'Limite de tentativas atingido.' : 'Há alterações locais que precisam de revisão.');
      await store.upsertTask({ id: task.id, title: task.title, departmentId: task.departmentId,
        status: retry ? 'backlog' : 'review', autonomousFailure: retry ? 'Execução anterior interrompida.' : reason });
      const dept = (await store.readOrgChart()).departments.find((item) => item.id === task.departmentId);
      if (dept?.activeTaskId === task.id) await store.updateDepartmentStatus(dept.id, 'idle', { activeTaskId: null, activeConversationId: null });
      if (!retry) escalation = { departmentId: task.departmentId, taskId: task.id, reason };
    });
    if (escalation) {
      const item: { departmentId: DepartmentId; taskId: string; reason: string } = escalation;
      await routeOperationalIssueProactively(store, {
        sourceDepartmentId: item.departmentId,
        sourceTaskId: item.taskId,
        title: `Recuperar execução autônoma interrompida em ${item.taskId}`,
        summary: item.reason,
        preferredOwner: 'tech-lead',
        createTask: true,
      });
    }
  }
}

async function readState(root: string): Promise<PlanningState | null> {
  try { return JSON.parse(await fs.readFile(path.join(root, 'studio', 'board', stateName), 'utf8')) as PlanningState; }
  catch (err) { if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null; throw err; }
}

export async function readAutonomyStatus(root: string): Promise<{ lastAttemptAt: string; result: string } | null> {
  const state = await readState(root);
  return state ? { lastAttemptAt: state.lastAttemptAt, result: state.result } : null;
}

async function writeState(root: string, state: PlanningState): Promise<void> {
  const file = path.join(root, 'studio', 'board', stateName);
  const temporary = `${file}.${randomUUID()}.tmp`;
  try { await fs.writeFile(temporary, JSON.stringify(state, null, 2) + '\n'); await fs.rename(temporary, file); }
  finally { await fs.unlink(temporary).catch(() => {}); }
}

function isCapacityTask(task: StudioTask): boolean {
  if (task.status === 'done') return false;
  if (task.id.startsWith('FIX-')) return false;
  if (task.id.startsWith('TSK-') && task.reviewPolicy !== 'technical') return false;
  if (task.id.startsWith('TSK-') && /\?/.test(task.title) && !/\b(?:apps|packages|tools)\//i.test(task.description)) return false;
  return true;
}

function checksFor(department: DepartmentId): TaskCheck[] {
  if (department === 'game-designer' || department === 'world-builder') return ['validate:content', 'test'];
  if (department === 'item-designer') return ['validate:content', 'typecheck', 'test'];
  if (department === 'playtester') return ['playtest', 'typecheck'];
  return ['typecheck', 'test'];
}

function skillsFor(department: DepartmentId): string[] {
  switch (department) {
    case 'game-designer':
    case 'world-builder':
      return ['validar-conteudo', 'preparar-handoff'];
    case 'item-designer':
      return ['criar-item-lore', 'validar-conteudo', 'preparar-handoff'];
    case 'core-engineer':
      return ['testar-simulacao', 'preparar-handoff'];
    case 'art-tech':
    case 'pixel-artist':
      return ['revisar-arte-tecnica', 'preparar-handoff'];
    case 'ui-designer':
      return ['revisar-interface', 'preparar-handoff'];
    case 'playtester':
      return ['executar-playtest', 'preparar-handoff'];
    default:
      return ['preparar-handoff'];
  }
}

export async function planStudioWork(store: StudioStore, consult: StudioConsultant, now = new Date()): Promise<string[]> {
  const root = store.repoRoot;
  const leaseId = randomUUID();
  const claim = await withStudioState(root, async () => {
    const state = await readState(root);
    const allTasks = await store.readTasks();
    const open = allTasks.filter(isCapacityTask);
    const readyBacklog = open.filter((task) => task.status === 'backlog').length;
    const effectiveCooldown = readyBacklog === 0 ? emptyBacklogCooldownMs : cooldownMs;
    const time = now.getTime();
    if (state && ((state.leaseUntil && Date.parse(state.leaseUntil) > time) || time - Date.parse(state.lastAttemptAt) < effectiveCooldown)) return 0;
    if (open.length >= MAX_OPEN_AUTONOMY_TASKS) return 0;
    await writeState(root, { lastAttemptAt: now.toISOString(), leaseUntil: new Date(time + 15 * 60 * 1000).toISOString(), leaseId, result: 'planejando' });
    return Math.min(5, MAX_OPEN_AUTONOMY_TASKS - open.length);
  });
  if (!claim) return [];
  let result = 'sem tarefas';
  let stage = 'leitura do projeto';
  try {
    const [org, tasks, dirty, context] = await Promise.all([store.readOrgChart(), store.readTasks(), dirtyFiles(root), planningContext(root)]);
    const lead = org.departments.find((dept) => dept.id === 'tech-lead');
    if (!lead) throw new Error('Tech Lead ausente.');
    const contextTasks = [...tasks.filter((task) => task.status !== 'done'), ...tasks.filter((task) => task.status === 'done').slice(-30)];
    const prompt = [
      'Atue como Orion, Tech Lead. Faça um plano incremental para a Milestone ativa, usando apenas decisões já aprovadas.',
      'Leia o roadmap, documentos relevantes, código e tarefas existentes. Procure melhorias reais e verificáveis; evite trabalho duplicado e tarefas artificiais.',
      'Não edite arquivos nem leia credenciais. Não proponha mudanças de pilares, identidade, contratos públicos, infraestrutura ou fechamento de milestone. Preencha question APENAS para decisão estratégica, criativa, de lore, estética ou de escopo que exija o Diretor humano; nunca para bugs, erros técnicos ou ajustes que a equipe pode resolver sozinha.',
      'Use apenas o contexto anexado. Não execute comandos nem use ferramentas.',
      'Na descrição, cite o comportamento observado e como verificar a melhoria. Evite defeitos hipotéticos e mudanças sem benefício demonstrável.',
      `Milestone: ${org.currentMilestone}. Máximo de tarefas: ${claim}.`,
      `Áreas permitidas por departamento: ${JSON.stringify(areas)}. Use arquivos específicos e evite arquivos com alterações locais.`,
      `Arquivos locais alterados (até 100): ${JSON.stringify([...dirty].slice(0, 100))}.`,
      `Tarefas recentes e abertas: ${JSON.stringify(contextTasks.map(({ id, title, status, departmentId }) => ({ id, title, status, departmentId })))}.`,
      'O campo summary deve conter somente JSON válido no formato {"tasks":[{"departmentId":"core-engineer","title":"...","description":"...","targetFiles":["packages/game-core/arquivo.ts"],"acceptanceCriteria":["..."],"after":[]}],"question":null}.',
      'after contém índices de tarefas anteriores no mesmo plano. Use tasks vazio se não houver melhoria segura. question é uma pergunta objetiva ao Diretor ou null.',
      context,
    ].join('\n');
    stage = 'consulta ao consultor';
    const response = await consult({ repoRoot: root, department: lead, prompt, readOnly: true });
    stage = 'validação do plano';
    const plan = parseAutonomyPlan(response.summary, org.departments, tasks, dirty, claim);
    const latestDirty = await dirtyFiles(root);
    return await withStudioState(root, async () => {
      if ((await readState(root))?.leaseId !== leaseId) return [];
      const current = await store.readTasks();
      if (current.filter(isCapacityTask).length + plan.tasks.length > MAX_OPEN_AUTONOMY_TASKS) return [];
      const checked = parseAutonomyPlan(JSON.stringify(plan), org.departments, current, latestDirty, claim);
      const ids = checked.tasks.map((_, index) => `AUT-${leaseId}-${index + 1}`);
      for (const [index, task] of checked.tasks.entries()) {
        await store.upsertTask({ id: ids[index], title: task.title, description: task.description, departmentId: task.departmentId,
          parentAgentId: 'tech-lead', milestone: org.currentMilestone, acceptedByDirector: true, priority: 'medium',
          dependsOn: task.after.map((i) => ids[i]!), acceptanceCriteria: task.acceptanceCriteria,
          skillIds: skillsFor(task.departmentId),
          reviewPolicy: 'technical', verificationChecks: checksFor(task.departmentId),
          autonomy: { planId: leaseId, targetFiles: task.targetFiles } });
        await store.enqueueDispatch({ kind: 'task_created', departmentId: task.departmentId, taskId: ids[index], summary: task.title });
      }
      if (checked.question) {
        const title = '[Autonomia] Decisão do Diretor';
        if (!(await store.readInbox()).some((item) => item.status === 'open' && item.title === title)) {
          await store.postInboxItem({ type: 'question', departmentId: 'tech-lead', pauseDepartment: false, title, summary: checked.question });
        }
      }
      result = ids.length ? `criadas ${ids.length} tarefas` : 'sem tarefas';
      return ids;
    });
  } catch (err) {
    const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    result = `falha: ${stage} — ${detail.slice(0, 180)}`;
    console.error(`[autonomia] Planejamento indisponível (${stage}): ${detail.slice(0, 300)}`);
    return [];
  } finally {
    await withStudioState(root, async () => {
      const state = await readState(root);
      if (state?.leaseId === leaseId) await writeState(root, { ...state, leaseId: null, leaseUntil: null, result });
    });
  }
}

export async function assessAutonomousTask(store: StudioStore, task: StudioTask, consult: StudioConsultant): Promise<TaskAssessment> {
  const lead = (await store.readOrgChart()).departments.find((dept) => dept.id === 'tech-lead');
  if (!lead || !task.autonomy) throw new Error('Revisão autônoma sem Tech Lead ou escopo.');
  const context = await reviewContext(store.repoRoot, task);
  const prompt = [
    'Atue como revisor independente Orion. Leia os arquivos entregues e confira os critérios, a direção aprovada e o escopo. Não edite arquivos.',
    'Solicite mudanças se houver defeito corrigível ou afirmação sem evidência. Exija o Diretor para decisão estratégica, alteração de pilares ou contrato público.',
    'Use apenas as diferenças e o contexto anexado. Não execute comandos nem use ferramentas.',
    `Tarefa: ${JSON.stringify({ title: task.title, description: task.description, criteria: task.acceptanceCriteria, files: task.autonomy.targetFiles })}`,
    'O campo summary deve conter somente JSON no formato {"decision":"approve|changes_requested|director_required","reason":"justificativa curta"}. Escolha um único valor de decision.',
    context,
  ].join('\n');
  const response = await consult({ repoRoot: store.repoRoot, department: lead, prompt, readOnly: true });
  const data = JSON.parse(response.summary) as { decision?: unknown; reason?: unknown };
  if (!data || !['approve', 'changes_requested', 'director_required'].includes(String(data.decision))) throw new Error('Revisão inválida.');
  return { decision: data.decision as TaskAssessment['decision'], reason: text(data.reason, 1200) };
}
