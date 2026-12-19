import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  DepartmentDocs,
  DepartmentId,
  DepartmentStatus,
  InboxFile,
  InboxItem,
  InboxItemType,
  OrgChart,
  ShowcaseFile,
  ShowcaseItem,
  ShowcaseStatus,
  StudioState,
  StudioTask,
  TaskBoardFile,
  TaskPriority,
  TaskStatus,
} from '../shared/types.js';

const VALID_DEPARTMENTS: readonly DepartmentId[] = [
  'tech-lead',
  'core-engineer',
  'art-tech',
  'ui-designer',
  'game-designer',
  'qa-engineer',
];

function nowIso(): string {
  return new Date().toISOString();
}

function assertDepartmentId(id: string): DepartmentId {
  if (!VALID_DEPARTMENTS.includes(id as DepartmentId)) {
    throw new Error(`Departamento inválido: ${id}`);
  }
  return id as DepartmentId;
}

async function readJson<T>(filePath: string): Promise<T> {
  const raw = await fs.readFile(filePath, 'utf-8');
  return JSON.parse(raw) as T;
}

async function writeJson(filePath: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf-8');
}

async function readTextSafe(filePath: string): Promise<string> {
  try {
    return await fs.readFile(filePath, 'utf-8');
  } catch {
    return '';
  }
}

export class StudioStore {
  readonly repoRoot: string;
  readonly studioDir: string;

  constructor(repoRoot: string) {
    this.repoRoot = path.resolve(repoRoot);
    this.studioDir = path.join(this.repoRoot, 'studio');
  }

  private get orgPath(): string {
    return path.join(this.studioDir, 'org-chart.json');
  }

  private get charterPath(): string {
    return path.join(this.studioDir, 'company-charter.md');
  }

  private get tasksPath(): string {
    return path.join(this.studioDir, 'board', 'tasks.json');
  }

  private get inboxPath(): string {
    return path.join(this.studioDir, 'inbox-director', 'items.json');
  }

  private get showcasesPath(): string {
    return path.join(this.studioDir, 'showcases', 'items.json');
  }

  private deptFile(departmentId: DepartmentId, file: 'IDENTITY.md' | 'MEMORY.md' | 'RETROSPECTIVES.md'): string {
    return path.join(this.studioDir, 'departments', departmentId, file);
  }

  async getState(): Promise<StudioState> {
    const [orgChart, charter, board, inboxFile, showcaseFile] = await Promise.all([
      readJson<OrgChart>(this.orgPath),
      readTextSafe(this.charterPath),
      readJson<TaskBoardFile>(this.tasksPath),
      readJson<InboxFile>(this.inboxPath),
      readJson<ShowcaseFile>(this.showcasesPath),
    ]);

    const docEntries = await Promise.all(
      VALID_DEPARTMENTS.map(async (id) => {
        const [identity, memory, retrospectives] = await Promise.all([
          readTextSafe(this.deptFile(id, 'IDENTITY.md')),
          readTextSafe(this.deptFile(id, 'MEMORY.md')),
          readTextSafe(this.deptFile(id, 'RETROSPECTIVES.md')),
        ]);
        return [id, { identity, memory, retrospectives }] as const;
      }),
    );

    const departmentDocs = Object.fromEntries(docEntries) as Record<DepartmentId, DepartmentDocs>;

    return {
      repoRoot: this.repoRoot,
      studioUpdatedAt: nowIso(),
      orgChart,
      charter,
      tasks: board.tasks,
      inbox: inboxFile.items,
      showcases: showcaseFile.items,
      departmentDocs,
    };
  }

  async upsertTask(input: {
    id?: string;
    title: string;
    departmentId: string;
    milestone?: string;
    status?: TaskStatus;
    priority?: TaskPriority;
    description?: string;
    acceptanceCriteria?: string[];
  }): Promise<StudioTask> {
    const departmentId = assertDepartmentId(input.departmentId);
    const board = await readJson<TaskBoardFile>(this.tasksPath);
    const timestamp = nowIso();

    if (input.id) {
      const idx = board.tasks.findIndex((t) => t.id === input.id);
      if (idx >= 0) {
        const current = board.tasks[idx];
        const updated: StudioTask = {
          ...current,
          title: input.title ?? current.title,
          departmentId,
          milestone: input.milestone ?? current.milestone,
          status: input.status ?? current.status,
          priority: input.priority ?? current.priority,
          description: input.description ?? current.description,
          acceptanceCriteria: input.acceptanceCriteria ?? current.acceptanceCriteria,
          updatedAt: timestamp,
        };
        board.tasks[idx] = updated;
        board.updatedAt = timestamp;
        await writeJson(this.tasksPath, board);
        return updated;
      }
    }

    const nextNum = board.tasks.length + 1;
    const newId = input.id || `TSK-${String(nextNum).padStart(3, '0')}`;
    const created: StudioTask = {
      id: newId,
      title: input.title,
      departmentId,
      milestone: input.milestone ?? 'Milestone 1',
      status: input.status ?? 'backlog',
      priority: input.priority ?? 'medium',
      description: input.description ?? '',
      acceptanceCriteria: input.acceptanceCriteria ?? [],
      updatedAt: timestamp,
    };
    board.tasks.push(created);
    board.updatedAt = timestamp;
    await writeJson(this.tasksPath, board);
    return created;
  }

  async deleteTask(taskId: string): Promise<boolean> {
    const board = await readJson<TaskBoardFile>(this.tasksPath);
    const before = board.tasks.length;
    board.tasks = board.tasks.filter((t) => t.id !== taskId);
    if (board.tasks.length === before) return false;
    board.updatedAt = nowIso();
    await writeJson(this.tasksPath, board);
    return true;
  }

  async postInboxItem(input: {
    type: InboxItemType;
    departmentId: string;
    title: string;
    summary: string;
    options?: string[];
    proposedIdentityRule?: string;
  }): Promise<InboxItem> {
    const departmentId = assertDepartmentId(input.departmentId);
    const inboxFile = await readJson<InboxFile>(this.inboxPath);
    const timestamp = nowIso();
    const nextNum = inboxFile.items.length + 1;

    const item: InboxItem = {
      id: `INB-${String(nextNum).padStart(3, '0')}`,
      type: input.type,
      status: 'open',
      departmentId,
      createdAt: timestamp,
      title: input.title,
      summary: input.summary,
      options: input.options,
      proposedIdentityRule: input.proposedIdentityRule ?? null,
      directorReply: null,
      resolvedAt: null,
    };

    inboxFile.items.unshift(item);
    inboxFile.updatedAt = timestamp;
    await writeJson(this.inboxPath, inboxFile);
    await this.updateDepartmentStatus(departmentId, 'waiting_director');
    return item;
  }

  async resolveInboxItem(input: {
    id: string;
    decision: 'answered' | 'approved' | 'rejected';
    reply: string;
  }): Promise<{ item: InboxItem; identityUpdated: boolean }> {
    const inboxFile = await readJson<InboxFile>(this.inboxPath);
    const idx = inboxFile.items.findIndex((item) => item.id === input.id);
    if (idx < 0) {
      throw new Error(`Item da Inbox não encontrado: ${input.id}`);
    }

    const timestamp = nowIso();
    const item = inboxFile.items[idx];
    item.status = input.decision;
    item.directorReply = input.reply;
    item.resolvedAt = timestamp;
    inboxFile.updatedAt = timestamp;

    let identityUpdated = false;
    if (item.type === 'self-improvement' && input.decision === 'approved' && item.proposedIdentityRule) {
      const idPath = this.deptFile(item.departmentId, 'IDENTITY.md');
      const existing = await readTextSafe(idPath);
      const dateStr = timestamp.slice(0, 10);
      const addition = `\n## Regra Aprovada pelo Diretor (${dateStr} — ${item.id})\n- ${item.proposedIdentityRule.trim()}\n`;
      await fs.writeFile(idPath, `${existing.trimEnd()}\n${addition}`, 'utf-8');
      identityUpdated = true;

      const retroPath = this.deptFile(item.departmentId, 'RETROSPECTIVES.md');
      const existingRetro = await readTextSafe(retroPath);
      const retroEntry = `\n## ${dateStr} — Auto-Melhoria Aprovada (${item.id})\n- **Regra promovida para IDENTITY.md:** ${item.proposedIdentityRule.trim()}\n- **Nota do Diretor:** ${input.reply || 'Aprovado.'}\n`;
      await fs.writeFile(retroPath, `${existingRetro.trimEnd()}\n${retroEntry}`, 'utf-8');
    }

    await writeJson(this.inboxPath, inboxFile);

    const hasOtherOpen = inboxFile.items.some(
      (i) => i.departmentId === item.departmentId && i.status === 'open',
    );
    if (!hasOtherOpen) {
      await this.updateDepartmentStatus(item.departmentId, 'idle');
    }

    return { item, identityUpdated };
  }

  async postShowcase(input: {
    milestone: string;
    departmentId: string;
    title: string;
    summary: string;
    previewFiles?: string[];
    previewUrl?: string;
  }): Promise<ShowcaseItem> {
    const departmentId = assertDepartmentId(input.departmentId);
    const file = await readJson<ShowcaseFile>(this.showcasesPath);
    const timestamp = nowIso();
    const nextNum = file.items.length + 1;

    const item: ShowcaseItem = {
      id: `SHW-${String(nextNum).padStart(3, '0')}`,
      milestone: input.milestone,
      departmentId,
      title: input.title,
      summary: input.summary,
      status: 'pending_review',
      createdAt: timestamp,
      previewFiles: input.previewFiles ?? [],
      previewUrl: input.previewUrl ?? null,
      directorFeedback: null,
    };

    file.items.unshift(item);
    file.updatedAt = timestamp;
    await writeJson(this.showcasesPath, file);
    return item;
  }

  async reviewShowcase(input: {
    id: string;
    status: ShowcaseStatus;
    feedback?: string;
  }): Promise<ShowcaseItem> {
    const file = await readJson<ShowcaseFile>(this.showcasesPath);
    const idx = file.items.findIndex((i) => i.id === input.id);
    if (idx < 0) {
      throw new Error(`Showcase não encontrado: ${input.id}`);
    }
    const item = file.items[idx];
    item.status = input.status;
    item.directorFeedback = input.feedback ?? item.directorFeedback ?? null;
    file.updatedAt = nowIso();
    await writeJson(this.showcasesPath, file);
    return item;
  }

  async logLearning(input: {
    departmentId: string;
    memoryNote?: string;
    retrospective?: {
      context: string;
      wentWell: string;
      friction: string;
      lesson: string;
    };
  }): Promise<{ memoryUpdated: boolean; retrospectiveUpdated: boolean }> {
    const departmentId = assertDepartmentId(input.departmentId);
    const dateStr = nowIso().slice(0, 10);
    let memoryUpdated = false;
    let retrospectiveUpdated = false;

    if (input.memoryNote && input.memoryNote.trim()) {
      const memPath = this.deptFile(departmentId, 'MEMORY.md');
      const existing = await readTextSafe(memPath);
      await fs.writeFile(
        memPath,
        `${existing.trimEnd()}\n\n### Aprendizado (${dateStr})\n- ${input.memoryNote.trim()}\n`,
        'utf-8',
      );
      memoryUpdated = true;
    }

    if (input.retrospective) {
      const retroPath = this.deptFile(departmentId, 'RETROSPECTIVES.md');
      const existing = await readTextSafe(retroPath);
      const r = input.retrospective;
      const entry = `\n## ${dateStr} — ${r.context}\n- **O que deu certo:** ${r.wentWell}\n- **Ponto de atrito:** ${r.friction}\n- **Lição aplicada:** ${r.lesson}\n`;
      await fs.writeFile(retroPath, `${existing.trimEnd()}\n${entry}`, 'utf-8');
      retrospectiveUpdated = true;
    }

    return { memoryUpdated, retrospectiveUpdated };
  }

  async updateDepartmentStatus(departmentId: string, status: DepartmentStatus): Promise<void> {
    const deptId = assertDepartmentId(departmentId);
    const org = await readJson<OrgChart>(this.orgPath);
    const dept = org.departments.find((d) => d.id === deptId);
    if (dept) {
      dept.status = status;
      await writeJson(this.orgPath, org);
    }
  }

  async saveDepartmentDoc(input: {
    departmentId: string;
    doc: 'identity' | 'memory';
    content: string;
  }): Promise<void> {
    const deptId = assertDepartmentId(input.departmentId);
    const fileName = input.doc === 'identity' ? 'IDENTITY.md' : 'MEMORY.md';
    await fs.writeFile(this.deptFile(deptId, fileName), input.content, 'utf-8');
  }
}
