import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface StudioStandupReport {
  generatedAt: string;
  rosterCount: number;
  totalDepartments: number;
  m2Done: number;
  m2Total: number;
  fixOpen: number;
  fixTotal: number;
  openPeerMessages: number;
  openTechEscalations: number;
  markdown: string;
  outputPath: string;
}

interface OrgDepartment {
  id: string;
  agentName?: string;
  title?: string;
  status?: string;
  activeTaskId?: string | null;
}

interface OrgChartFile {
  studioName?: string;
  currentMilestone?: string;
  departments?: OrgDepartment[];
}

interface BoardTask {
  id: string;
  title?: string;
  departmentId?: string;
  status?: string;
  priority?: string;
  dependsOn?: string[];
}

interface TasksFile {
  tasks?: BoardTask[];
}

interface AgentMessage {
  id: string;
  from?: string;
  to?: string;
  kind?: string;
  status?: string;
  taskId?: string | null;
  title?: string;
}

interface MessagesFile {
  messages?: AgentMessage[];
}

interface RuntimeConfigFile {
  activeSprintRoster?: unknown;
}

async function readJsonFile<T>(filePath: string): Promise<T> {
  const raw = await fs.readFile(filePath, 'utf-8');
  return JSON.parse(raw) as T;
}

async function readOptionalJsonFile<T>(filePath: string, fallback: T): Promise<T> {
  try {
    return await readJsonFile<T>(filePath);
  } catch {
    return fallback;
  }
}

function escapeCell(value: string): string {
  return value.replaceAll('|', '\\|').replaceAll('\r', ' ').replaceAll('\n', ' ').trim();
}

function statusRank(status: string | undefined): number {
  switch (status) {
    case 'in_progress':
      return 0;
    case 'review':
      return 1;
    case 'ready':
    case 'todo':
      return 2;
    case 'blocked':
      return 3;
    case 'backlog':
      return 4;
    default:
      return 5;
  }
}

function priorityRank(priority: string | undefined): number {
  switch (priority) {
    case 'high':
      return 0;
    case 'medium':
      return 1;
    case 'low':
      return 2;
    default:
      return 3;
  }
}

function formatDeptLabel(deptId: string, deptMap: Map<string, OrgDepartment>): string {
  const dept = deptMap.get(deptId);
  if (dept?.agentName) {
    return `${dept.agentName} (\`${deptId}\`)`;
  }
  return `\`${deptId}\``;
}

function formatPercent(done: number, total: number): string {
  if (total <= 0) return '0%';
  return `${Math.round((done / total) * 100)}%`;
}

export async function generateStudioStandup(repoRoot: string): Promise<StudioStandupReport> {
  const root = path.resolve(repoRoot);
  const studioDir = path.join(root, 'studio');
  const boardDir = path.join(studioDir, 'board');
  const outputPath = path.join(boardDir, 'standup.md');

  const [orgChart, tasksFile, messagesFile, runtimeConfig] = await Promise.all([
    readJsonFile<OrgChartFile>(path.join(studioDir, 'org-chart.json')),
    readJsonFile<TasksFile>(path.join(boardDir, 'tasks.json')),
    readJsonFile<MessagesFile>(path.join(boardDir, 'agent-messages.json')),
    readOptionalJsonFile<RuntimeConfigFile>(path.join(boardDir, 'runtime-config.json'), {}),
  ]);

  const departments = Array.isArray(orgChart.departments) ? orgChart.departments : [];
  const tasks = Array.isArray(tasksFile.tasks) ? tasksFile.tasks : [];
  const messages = Array.isArray(messagesFile.messages) ? messagesFile.messages : [];

  const deptMap = new Map<string, OrgDepartment>();
  for (const dept of departments) {
    if (dept.id) {
      deptMap.set(dept.id, dept);
    }
  }

  const taskMap = new Map<string, BoardTask>();
  for (const task of tasks) {
    if (task.id) {
      taskMap.set(task.id, task);
    }
  }

  const sanitizedRoster = Array.isArray(runtimeConfig.activeSprintRoster)
    ? (runtimeConfig.activeSprintRoster as unknown[])
        .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        .map((id) => id.trim())
    : [];
  const hasExplicitRoster = sanitizedRoster.length > 0;
  const rawRoster = hasExplicitRoster
    ? sanitizedRoster
    : departments.map((dept) => dept.id);
  const activeRosterIds = [...new Set(rawRoster)];

  const totalDepartments = departments.length;
  const rosterCount = activeRosterIds.length;

  const m2Tasks = tasks.filter((t) => t.id.startsWith('M2-'));
  const m2Done = m2Tasks.filter((t) => t.status === 'done').length;
  const m2Total = m2Tasks.length;

  const fixTasks = tasks.filter((t) => t.id.startsWith('FIX-'));
  const fixOpen = fixTasks.filter((t) => t.status !== 'done').length;
  const fixTotal = fixTasks.length;

  const openMessages = messages.filter((m) => m.status === 'open');
  const openPeerList = openMessages.filter((m) => m.kind !== 'tech_escalation');
  const openTechList = openMessages.filter((m) => m.kind === 'tech_escalation');
  const openPeerMessages = openPeerList.length;
  const openTechEscalations = openTechList.length;

  const messagesWithoutTaskIdTotal = messages.filter(
    (m) => m.taskId === null || m.taskId === undefined || m.taskId === '',
  ).length;
  const messagesWithoutTaskIdOpen = openMessages.filter(
    (m) => m.taskId === null || m.taskId === undefined || m.taskId === '',
  ).length;

  const generatedAt = new Date().toISOString();
  const studioName = orgChart.studioName?.trim() || 'FepoRag Studio';
  const milestone = orgChart.currentMilestone?.trim() || 'Não definida';

  const lines: string[] = [
    `# Standup Determinístico (Tier 0) — ${studioName}`,
    '',
    `- **Gerado em:** \`${generatedAt}\``,
    `- **Milestone atual:** ${milestone}`,
    `- **Roster Ativo:** **${rosterCount} / ${totalDepartments}** departamentos${hasExplicitRoster ? '' : ' (sem `activeSprintRoster` definido; todos ativos)'}`,
    `- **Integrantes do Roster:** ${activeRosterIds.length > 0 ? activeRosterIds.map((id) => formatDeptLabel(id, deptMap)).join(', ') : 'nenhum'}`,
    '',
    '## Métricas de Progresso',
    '',
    '| Métrica | Valor |',
    '| :--- | :--- |',
    `| Tarefas \`M2-*\` concluídas | **${m2Done} / ${m2Total}** (${formatPercent(m2Done, m2Total)}) |`,
    `| Tarefas \`FIX-*\` abertas | **${fixOpen} / ${fixTotal}** |`,
    `| Mensagens peer-to-peer abertas | **${openPeerMessages}** |`,
    `| Escaladas \`tech_escalation\` abertas | **${openTechEscalations}** |`,
    `| Mensagens sem \`taskId\` | **${messagesWithoutTaskIdTotal}** (${messagesWithoutTaskIdOpen} abertas) |`,
    '',
    '## Quem espera quem',
    '',
  ];

  const dependencyRows: string[] = [];
  for (const task of tasks) {
    if (task.status === 'done') continue;
    const deps = Array.isArray(task.dependsOn)
      ? task.dependsOn.filter((d): d is string => typeof d === 'string' && d.trim().length > 0)
      : [];
    if (deps.length === 0) continue;

    for (const depId of deps) {
      const depTask = taskMap.get(depId);
      if (depTask?.status === 'done') continue;
      const depStatus = depTask?.status ?? 'desconhecida';
      const depOwner = depTask?.departmentId ?? 'indefinido';
      const taskOwner = task.departmentId ?? 'indefinido';
      const detail = `${escapeCell(task.title ?? '')} (depende de \`${depId}\`: ${depStatus})`;
      dependencyRows.push(
        `| \`dependsOn\` | ${escapeCell(taskOwner)} | ${escapeCell(depOwner)} | \`${escapeCell(task.id)}\` | ${detail} |`,
      );
    }
  }

  const peerRows: string[] = openPeerList.map((msg) => {
    const from = msg.from ?? 'desconhecido';
    const to = msg.to ?? 'desconhecido';
    const kind = msg.kind ?? 'peer';
    const taskRef = msg.taskId ? `\`${escapeCell(msg.taskId)}\`` : '—';
    const title = escapeCell(msg.title ?? msg.id);
    return `| \`${escapeCell(kind)}\` | ${escapeCell(from)} | ${escapeCell(to)} | ${taskRef} | ${title} |`;
  });

  if (dependencyRows.length === 0 && peerRows.length === 0) {
    lines.push('_Nenhuma dependência pendente ou mensagem peer-to-peer aberta._');
  } else {
    lines.push('| Tipo | De (esperando) | Para (aguardado) | Task | Detalhe |');
    lines.push('| :--- | :--- | :--- | :--- | :--- |');
    lines.push(...dependencyRows, ...peerRows);
  }

  lines.push('', '## Próxima ação por departamento (Roster Ativo)', '');

  if (activeRosterIds.length === 0) {
    lines.push('_Nenhum departamento no roster ativo._');
  } else {
    for (const deptId of activeRosterIds) {
      const deptTasks = tasks
        .filter((t) => t.departmentId === deptId && t.status !== 'done')
        .sort((a, b) => {
          const byStatus = statusRank(a.status) - statusRank(b.status);
          if (byStatus !== 0) return byStatus;
          return priorityRank(a.priority) - priorityRank(b.priority);
        });

      const deptPeerMsgs = openPeerList.filter((m) => m.to === deptId);
      const deptTechMsgs = openTechList.filter((m) => m.to === deptId);
      const actions: string[] = [];

      const topTask = deptTasks[0];
      if (topTask) {
        const pendingDeps = (topTask.dependsOn ?? []).filter((depId) => {
          const dep = taskMap.get(depId);
          return dep ? dep.status !== 'done' : true;
        });
        const depNote =
          pendingDeps.length > 0
            ? ` — aguardando ${pendingDeps.map((d) => `\`${d}\``).join(', ')}`
            : '';
        actions.push(
          `Tarefa prioritária: \`${topTask.id}\` [${topTask.status ?? 'unknown'}] ${topTask.title ?? ''}${depNote}`,
        );
      }

      const topPeer = deptPeerMsgs[0];
      if (topPeer) {
        actions.push(
          `Mensagem aberta: \`${topPeer.id}\` (\`${topPeer.kind ?? 'peer'}\` de \`${topPeer.from ?? 'desconhecido'}\`): ${topPeer.title ?? ''}`,
        );
      } else if (deptTechMsgs.length > 0) {
        const topTech = deptTechMsgs[0];
        actions.push(
          `Escalada pendente: \`${topTech?.id ?? ''}\` (de \`${topTech?.from ?? 'desconhecido'}\`): ${topTech?.title ?? ''}`,
        );
      }

      const header = formatDeptLabel(deptId, deptMap);
      if (actions.length === 0) {
        lines.push(`- **${header}:** Nenhuma tarefa ou mensagem aberta pendente.`);
      } else {
        lines.push(`- **${header}:** ${actions.join(' | ')}`);
      }
    }
  }

  const markdown = `${lines.join('\n')}\n`;

  await fs.mkdir(boardDir, { recursive: true });
  await fs.writeFile(outputPath, markdown, 'utf-8');

  return {
    generatedAt,
    rosterCount,
    totalDepartments,
    m2Done,
    m2Total,
    fixOpen,
    fixTotal,
    openPeerMessages,
    openTechEscalations,
    markdown,
    outputPath,
  };
}

const isEntrypoint =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  const repoRoot = process.argv[2] ?? process.cwd();
  generateStudioStandup(repoRoot)
    .then((report) => {
      console.log(
        `[standup] Gerado ${report.outputPath} | Roster ${report.rosterCount}/${report.totalDepartments} | M2 ${report.m2Done}/${report.m2Total} | FIX ${report.fixOpen}/${report.fixTotal} | peer=${report.openPeerMessages} | tech=${report.openTechEscalations}`,
      );
    })
    .catch((err: unknown) => {
      console.error('[standup] Falha ao gerar standup:', err);
      process.exitCode = 1;
    });
}
