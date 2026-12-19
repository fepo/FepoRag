import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  BacklogAuditReport,
  DepartmentConfig,
  DepartmentDocs,
  DepartmentId,
  DepartmentScopedState,
  DepartmentStatus,
  DispatchEventKind,
  DispatchQueueFile,
  DispatchQueueItem,
  DispatchStatus,
  InboxFile,
  InboxItem,
  InboxItemType,
  LiveDepartmentActivity,
  ModelTier,
  OrgChart,
  ProofState,
  RecentFileTouch,
  ShowcaseFile,
  ShowcaseItem,
  ShowcaseStatus,
  StudioState,
  StudioSummaryState,
  StudioTask,
  TaskBoardFile,
  TaskPriority,
  TaskStatus,
} from './types.js';

export const VALID_DEPARTMENTS: readonly DepartmentId[] = [
  'tech-lead',
  'core-engineer',
  'art-tech',
  'ui-designer',
  'game-designer',
  'qa-engineer',
  'ops-watcher',
  'repo-auditor',
  'ux-reviewer',
];

function nowIso(): string {
  return new Date().toISOString();
}

export function assertDepartmentId(id: string): DepartmentId {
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

  private get dispatchQueuePath(): string {
    return path.join(this.studioDir, 'board', 'dispatch-queue.json');
  }

  private get inboxPath(): string {
    return path.join(this.studioDir, 'inbox-director', 'items.json');
  }

  private get showcasesPath(): string {
    return path.join(this.studioDir, 'showcases', 'items.json');
  }

  private deptFile(
    departmentId: DepartmentId,
    file: 'IDENTITY.md' | 'MEMORY.md' | 'RETROSPECTIVES.md',
  ): string {
    return path.join(this.studioDir, 'departments', departmentId, file);
  }

  async readOrgChart(): Promise<OrgChart> {
    return readJson<OrgChart>(this.orgPath);
  }

  async readTasks(): Promise<StudioTask[]> {
    const board = await readJson<TaskBoardFile>(this.tasksPath);
    return board.tasks;
  }

  async readInbox(): Promise<InboxItem[]> {
    const file = await readJson<InboxFile>(this.inboxPath);
    return file.items;
  }

  async readShowcases(): Promise<ShowcaseItem[]> {
    const file = await readJson<ShowcaseFile>(this.showcasesPath);
    return file.items;
  }

  async readDepartmentDocs(departmentId: DepartmentId): Promise<DepartmentDocs> {
    const id = assertDepartmentId(departmentId);
    const [identity, memory, retrospectives] = await Promise.all([
      readTextSafe(this.deptFile(id, 'IDENTITY.md')),
      readTextSafe(this.deptFile(id, 'MEMORY.md')),
      readTextSafe(this.deptFile(id, 'RETROSPECTIVES.md')),
    ]);
    return { identity, memory, retrospectives };
  }

  async readDispatchQueue(): Promise<DispatchQueueFile> {
    try {
      const file = await readJson<DispatchQueueFile>(this.dispatchQueuePath);
      return {
        updatedAt: file.updatedAt ?? nowIso(),
        paused: Boolean(file.paused),
        items: Array.isArray(file.items) ? file.items : [],
      };
    } catch {
      return {
        updatedAt: nowIso(),
        paused: false,
        items: [],
      };
    }
  }

  async setStudioPaused(paused: boolean): Promise<DispatchQueueFile> {
    const queue = await this.readDispatchQueue();
    queue.paused = paused;
    queue.updatedAt = nowIso();
    await writeJson(this.dispatchQueuePath, queue);
    return queue;
  }

  async enqueueDispatch(input: {
    kind: DispatchEventKind;
    departmentId: string;
    summary: string;
    taskId?: string | null;
    sourceId?: string | null;
    preferredModel?: ModelTier | null;
    note?: string | null;
  }): Promise<DispatchQueueItem> {
    const departmentId = assertDepartmentId(input.departmentId);
    const queue = await this.readDispatchQueue();
    const timestamp = nowIso();

    // Deduplicate pending dispatch for the same department + sourceId/taskId
    const existing = queue.items.find(
      (item) =>
        item.status === 'pending' &&
        item.departmentId === departmentId &&
        ((input.sourceId && item.sourceId === input.sourceId) ||
          (input.taskId && item.taskId === input.taskId && item.kind === input.kind)),
    );
    if (existing) {
      existing.summary = input.summary;
      if (input.preferredModel !== undefined) existing.preferredModel = input.preferredModel;
      if (input.note !== undefined) existing.note = input.note;
      queue.updatedAt = timestamp;
      await writeJson(this.dispatchQueuePath, queue);
      return existing;
    }

    const nextNum = queue.items.length + 1;
    const item: DispatchQueueItem = {
      id: `DSP-${String(nextNum).padStart(3, '0')}`,
      kind: input.kind,
      createdAt: timestamp,
      departmentId,
      taskId: input.taskId ?? null,
      sourceId: input.sourceId ?? null,
      summary: input.summary,
      preferredModel: input.preferredModel ?? null,
      status: 'pending',
      dispatchedAt: null,
      conversationId: null,
      note: input.note ?? null,
    };

    queue.items.unshift(item);
    // Keep queue bounded (last 100 events)
    if (queue.items.length > 100) {
      queue.items = queue.items.slice(0, 100);
    }
    queue.updatedAt = timestamp;
    await writeJson(this.dispatchQueuePath, queue);
    return item;
  }

  async updateDispatchItem(
    id: string,
    patch: {
      status?: DispatchStatus;
      dispatchedAt?: string | null;
      conversationId?: string | null;
      preferredModel?: ModelTier | null;
      note?: string | null;
    },
  ): Promise<DispatchQueueItem> {
    const queue = await this.readDispatchQueue();
    const idx = queue.items.findIndex((item) => item.id === id);
    if (idx < 0) {
      throw new Error(`Item de dispatch não encontrado: ${id}`);
    }
    const current = queue.items[idx]!;
    const updated: DispatchQueueItem = {
      ...current,
      status: patch.status ?? current.status,
      dispatchedAt: patch.dispatchedAt !== undefined ? patch.dispatchedAt : current.dispatchedAt,
      conversationId:
        patch.conversationId !== undefined ? patch.conversationId : current.conversationId,
      preferredModel:
        patch.preferredModel !== undefined ? patch.preferredModel : current.preferredModel,
      note: patch.note !== undefined ? patch.note : current.note,
    };
    queue.items[idx] = updated;
    queue.updatedAt = nowIso();
    await writeJson(this.dispatchQueuePath, queue);
    return updated;
  }

  /**
   * Lean summary state for LLM agents (~1-2 KB instead of ~45 KB full dump).
   */
  async getSummaryState(): Promise<StudioSummaryState> {
    const [orgChart, board, inboxFile, showcaseFile, queue] = await Promise.all([
      readJson<OrgChart>(this.orgPath),
      readJson<TaskBoardFile>(this.tasksPath),
      readJson<InboxFile>(this.inboxPath),
      readJson<ShowcaseFile>(this.showcasesPath),
      this.readDispatchQueue(),
    ]);

    return {
      scope: 'summary',
      repoRoot: this.repoRoot,
      studioUpdatedAt: nowIso(),
      currentMilestone: orgChart.currentMilestone,
      paused: queue.paused,
      departments: orgChart.departments.map((d) => ({
        id: d.id,
        agentName: d.agentName,
        status: d.status,
        activeTaskId: d.activeTaskId ?? null,
        activeConversationId: d.activeConversationId ?? null,
      })),
      tasks: board.tasks.map((t) => ({
        id: t.id,
        title: t.title,
        departmentId: t.departmentId,
        parentAgentId: t.parentAgentId,
        status: t.status,
        priority: t.priority,
        dependsOn: t.dependsOn ?? [],
      })),
      openInbox: inboxFile.items.filter((i) => i.status === 'open'),
      pendingShowcases: showcaseFile.items.filter((s) => s.status === 'pending_review'),
      pendingDispatches: queue.items.filter((d) => d.status === 'pending'),
    };
  }

  /**
   * Scoped state for a single department — avoids loading the other 6 departments' docs.
   */
  async getDepartmentState(departmentId: string): Promise<DepartmentScopedState> {
    const id = assertDepartmentId(departmentId);
    const [orgChart, board, inboxFile, showcaseFile, queue, docs] = await Promise.all([
      readJson<OrgChart>(this.orgPath),
      readJson<TaskBoardFile>(this.tasksPath),
      readJson<InboxFile>(this.inboxPath),
      readJson<ShowcaseFile>(this.showcasesPath),
      this.readDispatchQueue(),
      this.readDepartmentDocs(id),
    ]);

    const department = orgChart.departments.find((d) => d.id === id);
    if (!department) {
      throw new Error(`Departamento não encontrado em org-chart.json: ${id}`);
    }
    const liveActivity = await this.probeLiveActivity(department);

    return {
      scope: 'department',
      repoRoot: this.repoRoot,
      studioUpdatedAt: nowIso(),
      currentMilestone: orgChart.currentMilestone,
      department,
      docs,
      liveActivity,
      tasks: board.tasks.filter((t) => t.departmentId === id || t.parentAgentId === id),
      openInbox: inboxFile.items.filter((i) => i.status === 'open' && i.departmentId === id),
      pendingShowcases: showcaseFile.items.filter(
        (s) => s.status === 'pending_review' && s.departmentId === id,
      ),
      pendingDispatches: queue.items.filter((d) => d.status === 'pending' && d.departmentId === id),
    };
  }

  async getState(): Promise<StudioState> {
    const [orgChart, charter, board, inboxFile, showcaseFile, dispatchQueue] = await Promise.all([
      readJson<OrgChart>(this.orgPath),
      readTextSafe(this.charterPath),
      readJson<TaskBoardFile>(this.tasksPath),
      readJson<InboxFile>(this.inboxPath),
      readJson<ShowcaseFile>(this.showcasesPath),
      this.readDispatchQueue(),
    ]);

    const docEntries = await Promise.all(
      VALID_DEPARTMENTS.map(async (id) => {
        const docs = await this.readDepartmentDocs(id);
        return [id, docs] as const;
      }),
    );

    const departmentDocs = Object.fromEntries(docEntries) as Record<DepartmentId, DepartmentDocs>;

    const liveEntries = await Promise.all(
      orgChart.departments.map(async (dept) => {
        const activity = await this.probeLiveActivity(dept);
        return [dept.id, activity] as const;
      }),
    );
    const liveActivity = Object.fromEntries(liveEntries) as Record<
      DepartmentId,
      LiveDepartmentActivity
    >;

    return {
      repoRoot: this.repoRoot,
      studioUpdatedAt: nowIso(),
      orgChart,
      charter,
      tasks: board.tasks,
      inbox: inboxFile.items,
      showcases: showcaseFile.items,
      departmentDocs,
      liveActivity,
      dispatchQueue,
    };
  }

  private async collectRecentFiles(ownedPaths: string[], nowMs: number): Promise<RecentFileTouch[]> {
    const results: { relativePath: string; bytes: number; mtimeMs: number }[] = [];
    const skipDirs = new Set(['node_modules', 'dist', '.git']);

    const walk = async (absPath: string, depth: number): Promise<void> => {
      if (depth > 5) return;
      let stat;
      try {
        stat = await fs.stat(absPath);
      } catch {
        return;
      }
      if (stat.isFile()) {
        const rel = path.relative(this.repoRoot, absPath).replace(/\\/g, '/');
        results.push({ relativePath: rel, bytes: stat.size, mtimeMs: stat.mtimeMs });
        return;
      }
      if (stat.isDirectory()) {
        let entries;
        try {
          entries = await fs.readdir(absPath, { withFileTypes: true });
        } catch {
          return;
        }
        for (const entry of entries) {
          if (entry.isDirectory() && skipDirs.has(entry.name)) continue;
          await walk(path.join(absPath, entry.name), depth + 1);
        }
      }
    };

    for (const rel of ownedPaths) {
      await walk(path.join(this.repoRoot, rel), 0);
    }

    results.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return results.slice(0, 6).map((r) => ({
      relativePath: r.relativePath,
      bytes: r.bytes,
      modifiedAt: new Date(r.mtimeMs).toISOString(),
      modifiedSecondsAgo: Math.max(0, Math.round((nowMs - r.mtimeMs) / 1000)),
    }));
  }

  async probeLiveActivity(dept: DepartmentConfig): Promise<LiveDepartmentActivity> {
    const nowMs = Date.now();
    const recentFiles = await this.collectRecentFiles(dept.ownedPaths, nowMs);
    const convId = dept.activeConversationId ?? null;

    let transcriptPath: string | null = null;
    let transcriptSteps = 0;
    let lastStepStatus: string | null = null;
    let lastStepAt: string | null = null;
    let lastStepSecondsAgo: number | null = null;
    let lastActionSnippet: string | null = null;

    if (convId) {
      const candidate = path.join(
        os.homedir(),
        '.gemini',
        'antigravity',
        'brain',
        convId,
        '.system_generated',
        'logs',
        'transcript.jsonl',
      );
      try {
        const stat = await fs.stat(candidate);
        transcriptPath = candidate;
        const raw = await fs.readFile(candidate, 'utf-8');
        const lines = raw
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        transcriptSteps = lines.length;
        if (lines.length > 0) {
          const last = JSON.parse(lines[lines.length - 1]!) as {
            status?: string;
            type?: string;
            created_at?: string;
            content?: string;
          };
          lastStepStatus = last.status ?? null;
          const tsMs = last.created_at ? Date.parse(last.created_at) : stat.mtimeMs;
          const effectiveMs = Number.isFinite(tsMs) ? Math.max(tsMs, stat.mtimeMs) : stat.mtimeMs;
          lastStepAt = new Date(effectiveMs).toISOString();
          lastStepSecondsAgo = Math.max(0, Math.round((nowMs - effectiveMs) / 1000));
          const cleaned = (last.content ?? '')
            .replace(/^Created At:.*\r?\n?/gm, '')
            .replace(/^Completed At:.*\r?\n?/gm, '')
            .replace(/\s+/g, ' ')
            .trim();
          lastActionSnippet = cleaned
            ? cleaned.slice(0, 140)
            : last.type
              ? `${last.type} (${last.status ?? 'OK'})`
              : null;
        }
      } catch {
        // Transcript não encontrado ou conversa ainda inicializando
      }
    }

    const newestFileAge = recentFiles.length > 0 ? recentFiles[0]!.modifiedSecondsAgo : null;
    const freshestAge =
      lastStepSecondsAgo !== null && newestFileAge !== null
        ? Math.min(lastStepSecondsAgo, newestFileAge)
        : (lastStepSecondsAgo ?? newestFileAge);

    let proofState: ProofState = 'idle';
    if (lastStepStatus === 'RUNNING' || (freshestAge !== null && freshestAge <= 120)) {
      proofState = 'verified_active';
    } else if (freshestAge !== null && freshestAge <= 600) {
      proofState = 'recent';
    } else if (dept.status === 'working') {
      proofState = 'stalled_warning';
    }

    return {
      departmentId: dept.id,
      proofState,
      conversationId: convId,
      transcriptPath,
      transcriptSteps,
      lastStepStatus,
      lastStepAt,
      lastStepSecondsAgo,
      lastActionSnippet,
      recentFiles,
    };
  }

  async upsertTask(input: {
    id?: string;
    title: string;
    departmentId: string;
    parentAgentId?: string;
    milestone?: string;
    status?: TaskStatus;
    priority?: TaskPriority;
    acceptedByDirector?: boolean;
    dependsOn?: string[];
    description?: string;
    acceptanceCriteria?: string[];
  }): Promise<StudioTask> {
    const departmentId = assertDepartmentId(input.departmentId);
    const defaultParent: DepartmentId = departmentId === 'tech-lead' ? 'ops-watcher' : 'tech-lead';
    const parentAgentId = input.parentAgentId ? assertDepartmentId(input.parentAgentId) : undefined;
    const board = await readJson<TaskBoardFile>(this.tasksPath);
    const timestamp = nowIso();

    if (input.id) {
      const idx = board.tasks.findIndex((t) => t.id === input.id);
      if (idx >= 0) {
        const current = board.tasks[idx]!;
        const updated: StudioTask = {
          ...current,
          title: input.title ?? current.title,
          departmentId,
          parentAgentId: parentAgentId ?? current.parentAgentId ?? defaultParent,
          milestone: input.milestone ?? current.milestone,
          status: input.status ?? current.status,
          priority: input.priority ?? current.priority,
          acceptedByDirector: input.acceptedByDirector ?? current.acceptedByDirector ?? true,
          dependsOn: input.dependsOn ?? current.dependsOn ?? [],
          lastHeartbeatAt: timestamp,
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
      parentAgentId: parentAgentId ?? defaultParent,
      milestone: input.milestone ?? 'Milestone 1',
      status: input.status ?? 'backlog',
      priority: input.priority ?? 'medium',
      acceptedByDirector: input.acceptedByDirector ?? true,
      dependsOn: input.dependsOn ?? [],
      lastHeartbeatAt: timestamp,
      description: input.description ?? '',
      acceptanceCriteria: input.acceptanceCriteria ?? [],
      updatedAt: timestamp,
    };
    board.tasks.push(created);
    board.updatedAt = timestamp;
    await writeJson(this.tasksPath, board);
    return created;
  }

  async auditBacklog(staleMinutes = 30): Promise<BacklogAuditReport> {
    const board = await readJson<TaskBoardFile>(this.tasksPath);
    const nowMs = Date.now();
    const staleThresholdMs = staleMinutes * 60 * 1000;

    const statusById = new Map<string, TaskStatus>();
    for (const t of board.tasks) statusById.set(t.id, t.status);

    const readyToStart: string[] = [];
    const activeProtected: string[] = [];
    const needsReview: string[] = [];
    const missingParent: string[] = [];
    const stalled: string[] = [];

    for (const task of board.tasks) {
      if (!task.parentAgentId) {
        missingParent.push(task.id);
      }
      if (task.status === 'backlog') {
        const deps = task.dependsOn ?? [];
        const allDepsMet = deps.every((depId) => {
          const st = statusById.get(depId);
          return st === 'review' || st === 'done';
        });
        if (allDepsMet) readyToStart.push(task.id);
      } else if (task.status === 'in_progress') {
        const hb = task.lastHeartbeatAt ?? task.updatedAt;
        const ageMs = hb ? nowMs - Date.parse(hb) : 0;
        if (Number.isFinite(ageMs) && ageMs > staleThresholdMs) {
          stalled.push(task.id);
        } else {
          activeProtected.push(task.id);
        }
      } else if (task.status === 'review') {
        needsReview.push(task.id);
      }
    }

    const summary = [
      `Auditoria Cronos: ${readyToStart.length} pronta(s) no backlog [${readyToStart.join(', ') || 'nenhuma'}]`,
      `${activeProtected.length} em foco protegido [${activeProtected.join(', ') || 'nenhuma'}]`,
      `${needsReview.length} em revisão [${needsReview.join(', ') || 'nenhuma'}]`,
      `${stalled.length} travada(s) [${stalled.join(', ') || 'nenhuma'}]`,
    ].join(' · ');

    return {
      auditedAt: nowIso(),
      readyToStart,
      activeProtected,
      needsReview,
      missingParent,
      stalled,
      summary,
    };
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
    enqueueDispatch?: boolean;
  }): Promise<{ item: InboxItem; identityUpdated: boolean; dispatchItem?: DispatchQueueItem }> {
    const inboxFile = await readJson<InboxFile>(this.inboxPath);
    const idx = inboxFile.items.findIndex((item) => item.id === input.id);
    if (idx < 0) {
      throw new Error(`Item da Inbox não encontrado: ${input.id}`);
    }

    const timestamp = nowIso();
    const item = inboxFile.items[idx]!;
    item.status = input.decision;
    item.directorReply = input.reply;
    item.resolvedAt = timestamp;
    inboxFile.updatedAt = timestamp;

    let identityUpdated = false;
    if (
      item.type === 'self-improvement' &&
      input.decision === 'approved' &&
      item.proposedIdentityRule
    ) {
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

    let dispatchItem: DispatchQueueItem | undefined;
    if (input.enqueueDispatch !== false && input.decision !== 'rejected') {
      dispatchItem = await this.enqueueDispatch({
        kind: 'inbox_resolved',
        departmentId: item.departmentId,
        sourceId: item.id,
        summary: `Diretor decidiu ${item.id} (${input.decision}): ${input.reply || item.title}`,
      });
    }

    return { item, identityUpdated, dispatchItem };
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
    enqueueDispatch?: boolean;
  }): Promise<{ item: ShowcaseItem; dispatchItem?: DispatchQueueItem }> {
    const file = await readJson<ShowcaseFile>(this.showcasesPath);
    const idx = file.items.findIndex((i) => i.id === input.id);
    if (idx < 0) {
      throw new Error(`Showcase não encontrado: ${input.id}`);
    }
    const item = file.items[idx]!;
    item.status = input.status;
    item.directorFeedback = input.feedback ?? item.directorFeedback ?? null;
    file.updatedAt = nowIso();
    await writeJson(this.showcasesPath, file);

    let dispatchItem: DispatchQueueItem | undefined;
    if (input.enqueueDispatch !== false && input.status === 'changes_requested') {
      dispatchItem = await this.enqueueDispatch({
        kind: 'showcase_reviewed',
        departmentId: item.departmentId,
        sourceId: item.id,
        summary: `Diretor pediu ajustes no Showcase ${item.id} ("${item.title}"): ${input.feedback || 'Revisar entrega.'}`,
      });
    } else if (input.enqueueDispatch !== false && input.status === 'approved') {
      dispatchItem = await this.enqueueDispatch({
        kind: 'showcase_reviewed',
        departmentId: 'ops-watcher',
        sourceId: item.id,
        summary: `Showcase ${item.id} ("${item.title}") aprovado pelo Diretor. Verificar tarefas destravadas no backlog.`,
        preferredModel: 'flash_lite',
      });
    }

    return { item, dispatchItem };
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

  async updateDepartmentStatus(
    departmentId: string,
    status: DepartmentStatus,
    extra?: { activeConversationId?: string | null; activeTaskId?: string | null },
  ): Promise<void> {
    const deptId = assertDepartmentId(departmentId);
    const org = await readJson<OrgChart>(this.orgPath);
    const dept = org.departments.find((d) => d.id === deptId);
    if (dept) {
      dept.status = status;
      if (extra && 'activeConversationId' in extra) {
        dept.activeConversationId = extra.activeConversationId ?? null;
      }
      if (extra && 'activeTaskId' in extra) {
        dept.activeTaskId = extra.activeTaskId ?? null;
      }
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
