import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fingerprintTaskFiles } from './task-delivery.js';
import { withStudioState } from './state-lock.js';
import { validateSkillIds } from './skills.js';
import { buildFeaturePipelineTasks } from './pipelines.js';
import { consolidateMemoryText, consolidateRetroText } from './memory.js';
import type {
  ArchitectSpec,
  PipelineTemplateId,
  AgentMessage,
  AgentMessageKind,
  AgentMessagesFile,
  BacklogAuditReport,
  AutonomousTaskScope,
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
  RoadmapFile,
  ShowcaseFile,
  ShowcaseItem,
  ShowcaseStatus,
  StudioState,
  StudioSummaryState,
  StudioTask,
  TaskBoardFile,
  TaskCheck,
  TaskCheckResult,
  TaskAssessment,
  TaskDelivery,
  TaskPriority,
  TaskReviewPolicy,
  TaskStatus,
} from './types.js';

export const VALID_DEPARTMENTS: readonly DepartmentId[] = [
  'tech-lead',
  'core-engineer',
  'art-tech',
  'pixel-artist',
  'ui-designer',
  'audio-designer',
  'game-designer',
  'item-designer',
  'world-builder',
  'qa-engineer',
  'ops-watcher',
  'repo-auditor',
  'ux-reviewer',
  'playtester',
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
  const temporary = `${filePath}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, `${JSON.stringify(data, null, 2)}\n`, 'utf-8');
    await fs.rename(temporary, filePath);
  } finally { await fs.unlink(temporary).catch(() => {}); }
}

async function readTextSafe(filePath: string): Promise<string> {
  try {
    return await fs.readFile(filePath, 'utf-8');
  } catch {
    return '';
  }
}

interface StudioMutationArgs {
  setStudioPaused(paused: boolean): void;
  recordCronosCycle(ranAt: string, reviewedTasks: string[], actions: number): void;
  enqueueDispatch(input: { kind: DispatchEventKind; departmentId: string; summary: string; taskId?: string | null; sourceId?: string | null; preferredModel?: ModelTier | null; note?: string | null }): void;
  updateDispatchItem(id: string, patch: { status?: DispatchStatus; dispatchedAt?: string | null; conversationId?: string | null; preferredModel?: ModelTier | null; note?: string | null }): void;
  upsertTask(input: { id?: string; title: string; departmentId: string; parentAgentId?: string; milestone?: string; status?: TaskStatus; priority?: TaskPriority; acceptedByDirector?: boolean; dependsOn?: string[]; skillIds?: string[]; description?: string; acceptanceCriteria?: string[]; reviewPolicy?: TaskReviewPolicy; verificationChecks?: TaskCheck[]; autonomy?: AutonomousTaskScope; autonomousAttempts?: number; autonomousFailure?: string }): void;
  submitTaskDelivery(taskId: string, files: string[], execution?: TaskDelivery['execution']): void;
  reviewTaskDelivery(taskId: string, deliveryId: string, checks: TaskCheckResult[], assessment?: TaskAssessment): void;
  approveTaskByDirector(taskId: string): void;
  configureTaskReview(taskId: string, policy: TaskReviewPolicy, checks: TaskCheck[]): void;
  deleteTask(taskId: string): void;
  postInboxItem(input: { type: InboxItemType; departmentId: string; title: string; summary: string; options?: string[]; proposedIdentityRule?: string; pauseDepartment?: boolean }): void;
  resolveInboxItem(input: { id: string; decision: 'answered' | 'approved' | 'rejected'; reply: string; enqueueDispatch?: boolean }): void;
  postShowcase(input: { milestone: string; departmentId: string; title: string; summary: string; previewFiles?: string[]; previewUrl?: string }): void;
  reviewShowcase(input: { id: string; status: ShowcaseStatus; feedback?: string; enqueueDispatch?: boolean }): void;
  logLearning(input: { departmentId: string; memoryNote?: string; retrospective?: { context: string; wentWell: string; friction: string; lesson: string } }): void;
  updateDepartmentStatus(departmentId: string, status: DepartmentStatus, extra?: { activeConversationId?: string | null; activeTaskId?: string | null }): void;
  saveDepartmentDoc(input: { departmentId: string; doc: 'identity' | 'memory'; content: string }): void;
  postAgentMessage(input: { from: string; to: string; kind: AgentMessageKind; title: string; body: string; taskId?: string | null; files?: string[] }): void;
  resolveAgentMessage(input: { id: string; reply?: string }): void;
  saveArchitectSpec(taskId: string, input: { authoredBy?: string; targetFiles: string[]; plan: string }): void;
  createFeaturePipeline(input: { templateId: PipelineTemplateId; slug: string; titlePrefix: string; milestone?: string; summary: string }): void;
  consolidateDepartmentMemory(departmentId: string): void;
  consolidateAllMemories(): void;
}

export class StudioStore {
  readonly repoRoot: string;
  readonly studioDir: string;

  constructor(repoRoot: string) {
    this.repoRoot = path.resolve(repoRoot);
    this.studioDir = path.join(this.repoRoot, 'studio');
  }

  async setStudioPaused(...args: Parameters<StudioMutationArgs['setStudioPaused']>) { return withStudioState(this.repoRoot, () => this.setStudioPausedUnlocked(...args)); }
  async recordCronosCycle(...args: Parameters<StudioMutationArgs['recordCronosCycle']>) { return withStudioState(this.repoRoot, () => this.recordCronosCycleUnlocked(...args)); }
  async enqueueDispatch(...args: Parameters<StudioMutationArgs['enqueueDispatch']>) { return withStudioState(this.repoRoot, () => this.enqueueDispatchUnlocked(...args)); }
  async updateDispatchItem(...args: Parameters<StudioMutationArgs['updateDispatchItem']>) { return withStudioState(this.repoRoot, () => this.updateDispatchItemUnlocked(...args)); }
  async upsertTask(...args: Parameters<StudioMutationArgs['upsertTask']>) { return withStudioState(this.repoRoot, () => this.upsertTaskUnlocked(...args)); }
  async submitTaskDelivery(...args: Parameters<StudioMutationArgs['submitTaskDelivery']>) { return withStudioState(this.repoRoot, () => this.submitTaskDeliveryUnlocked(...args)); }
  async reviewTaskDelivery(...args: Parameters<StudioMutationArgs['reviewTaskDelivery']>) { return withStudioState(this.repoRoot, () => this.reviewTaskDeliveryUnlocked(...args)); }
  async approveTaskByDirector(...args: Parameters<StudioMutationArgs['approveTaskByDirector']>) { return withStudioState(this.repoRoot, () => this.approveTaskByDirectorUnlocked(...args)); }
  async configureTaskReview(...args: Parameters<StudioMutationArgs['configureTaskReview']>) { return withStudioState(this.repoRoot, () => this.configureTaskReviewUnlocked(...args)); }
  async deleteTask(...args: Parameters<StudioMutationArgs['deleteTask']>) { return withStudioState(this.repoRoot, () => this.deleteTaskUnlocked(...args)); }
  async postInboxItem(...args: Parameters<StudioMutationArgs['postInboxItem']>) { return withStudioState(this.repoRoot, () => this.postInboxItemUnlocked(...args)); }
  async resolveInboxItem(...args: Parameters<StudioMutationArgs['resolveInboxItem']>) { return withStudioState(this.repoRoot, () => this.resolveInboxItemUnlocked(...args)); }
  async postShowcase(...args: Parameters<StudioMutationArgs['postShowcase']>) { return withStudioState(this.repoRoot, () => this.postShowcaseUnlocked(...args)); }
  async reviewShowcase(...args: Parameters<StudioMutationArgs['reviewShowcase']>) { return withStudioState(this.repoRoot, () => this.reviewShowcaseUnlocked(...args)); }
  async logLearning(...args: Parameters<StudioMutationArgs['logLearning']>) { return withStudioState(this.repoRoot, () => this.logLearningUnlocked(...args)); }
  async updateDepartmentStatus(...args: Parameters<StudioMutationArgs['updateDepartmentStatus']>) { return withStudioState(this.repoRoot, () => this.updateDepartmentStatusUnlocked(...args)); }
  async saveDepartmentDoc(...args: Parameters<StudioMutationArgs['saveDepartmentDoc']>) { return withStudioState(this.repoRoot, () => this.saveDepartmentDocUnlocked(...args)); }
  async postAgentMessage(...args: Parameters<StudioMutationArgs['postAgentMessage']>) { return withStudioState(this.repoRoot, () => this.postAgentMessageUnlocked(...args)); }
  async resolveAgentMessage(...args: Parameters<StudioMutationArgs['resolveAgentMessage']>) { return withStudioState(this.repoRoot, () => this.resolveAgentMessageUnlocked(...args)); }
  async saveArchitectSpec(...args: Parameters<StudioMutationArgs['saveArchitectSpec']>) { return withStudioState(this.repoRoot, () => this.saveArchitectSpecUnlocked(...args)); }
  async createFeaturePipeline(...args: Parameters<StudioMutationArgs['createFeaturePipeline']>) { return withStudioState(this.repoRoot, () => this.createFeaturePipelineUnlocked(...args)); }
  async consolidateDepartmentMemory(...args: Parameters<StudioMutationArgs['consolidateDepartmentMemory']>) { return withStudioState(this.repoRoot, () => this.consolidateDepartmentMemoryUnlocked(...args)); }
  async consolidateAllMemories() { return withStudioState(this.repoRoot, async () => { for (const id of VALID_DEPARTMENTS) await this.consolidateDepartmentMemoryUnlocked(id); }); }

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

  private get agentMessagesPath(): string {
    return path.join(this.studioDir, 'board', 'agent-messages.json');
  }

  private get roadmapPath(): string {
    return path.join(this.studioDir, 'board', 'roadmap.json');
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

  async readRoadmap(): Promise<RoadmapFile | null> {
    try {
      return await readJson<RoadmapFile>(this.roadmapPath);
    } catch {
      return null;
    }
  }

  async readAgentMessages(): Promise<AgentMessage[]> {
    try {
      const file = await readJson<AgentMessagesFile>(this.agentMessagesPath);
      return Array.isArray(file.messages) ? file.messages : [];
    } catch {
      return [];
    }
  }

  private async postAgentMessageUnlocked(input: {
    from: string;
    to: string;
    kind: AgentMessageKind;
    title: string;
    body: string;
    taskId?: string | null;
    files?: string[];
  }): Promise<AgentMessage> {
    const from = assertDepartmentId(input.from);
    const to = assertDepartmentId(input.to);
    if (from === to) {
      throw new Error('Não é possível enviar mensagem interna para o mesmo departamento.');
    }
    const messages = await this.readAgentMessages();
    const timestamp = nowIso();
    const nextNum = messages.length + 1;
    const existingOpen = messages.find(
      (m) => m.status === 'open' && m.from === from && m.to === to && m.kind === input.kind && m.title === input.title.trim(),
    );
    if (existingOpen) {
      return existingOpen;
    }
    const msg: AgentMessage = {
      id: `MSG-${String(nextNum).padStart(3, '0')}`,
      from,
      to,
      kind: input.kind,
      status: 'open',
      taskId: input.taskId ?? null,
      title: input.title.trim().slice(0, 140),
      body: input.body.trim().slice(0, 2000),
      files: input.files?.slice(0, 12),
      createdAt: timestamp,
      resolvedAt: null,
      reply: null,
    };
    const nextList = [msg, ...messages].slice(0, 200);
    await writeJson(this.agentMessagesPath, { updatedAt: timestamp, messages: nextList } satisfies AgentMessagesFile);
    return msg;
  }

  private async resolveAgentMessageUnlocked(input: { id: string; reply?: string }): Promise<AgentMessage> {
    const messages = await this.readAgentMessages();
    const target = messages.find((m) => m.id === input.id);
    if (!target) {
      throw new Error(`Mensagem interna não encontrada: ${input.id}`);
    }
    const timestamp = nowIso();
    target.status = 'resolved';
    target.resolvedAt = timestamp;
    if (input.reply !== undefined) target.reply = input.reply.trim().slice(0, 1000);
    await writeJson(this.agentMessagesPath, { updatedAt: timestamp, messages } satisfies AgentMessagesFile);
    return target;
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
        lastCycle: file.lastCycle,
      };
    } catch {
      return {
        updatedAt: nowIso(),
        paused: false,
        items: [],
      };
    }
  }

  private async setStudioPausedUnlocked(paused: boolean): Promise<DispatchQueueFile> {
    const queue = await this.readDispatchQueue();
    queue.paused = paused;
    queue.updatedAt = nowIso();
    await writeJson(this.dispatchQueuePath, queue);
    return queue;
  }

  private async recordCronosCycleUnlocked(ranAt: string, reviewedTasks: string[], actions: number): Promise<void> {
    const queue = await this.readDispatchQueue();
    queue.lastCycle = { ranAt, reviewedTasks, actions };
    queue.updatedAt = nowIso();
    await writeJson(this.dispatchQueuePath, queue);
  }

  private async enqueueDispatchUnlocked(input: {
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

  private async updateDispatchItemUnlocked(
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
    const [orgChart, charter, board, inboxFile, showcaseFile, dispatchQueue, agentMessages] = await Promise.all([
      readJson<OrgChart>(this.orgPath),
      readTextSafe(this.charterPath),
      readJson<TaskBoardFile>(this.tasksPath),
      readJson<InboxFile>(this.inboxPath),
      readJson<ShowcaseFile>(this.showcasesPath),
      this.readDispatchQueue(),
      this.readAgentMessages(),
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
      agentMessages,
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

    if (convId && /^(?:ollama|codex)-/.test(convId)) {
      const leaseCandidates = [this.repoRoot];
      if (convId.startsWith('codex-')) {
        leaseCandidates.push(path.join(this.repoRoot, '.task-worker', dept.id));
      }
      for (const candidateRoot of leaseCandidates) {
        const id = createHash('sha256').update(path.resolve(candidateRoot).toLowerCase()).digest('hex').slice(0, 20);
        const lockPath = path.join(os.tmpdir(), `feporag-ollama-${id}.lock`);
        const contents = await fs.readFile(lockPath, 'utf8').catch(() => null);
        if (contents !== null) {
          const pid = Number(contents.trim());
          let alive = false;
          if (!Number.isInteger(pid) || pid <= 0) {
            alive = true;
          } else {
            try {
              process.kill(pid, 0);
              alive = true;
            } catch (err) {
              alive = (err as NodeJS.ErrnoException).code !== 'ESRCH';
            }
          }
          if (alive) {
            return {
              departmentId: dept.id,
              proofState: 'verified_active',
              conversationId: convId,
              transcriptPath: null,
              transcriptSteps: 0,
              lastStepStatus: 'RUNNING',
              lastStepAt: new Date(nowMs).toISOString(),
              lastStepSecondsAgo: 0,
              lastActionSnippet: convId.startsWith('ollama-')
                ? 'Executando localmente via Ollama/DeepSeek (processo ativo).'
                : 'Executando localmente via Codex (processo ativo).',
              recentFiles,
            };
          }
        }
      }
    } else if (convId) {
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

  private async upsertTaskUnlocked(input: {
    id?: string;
    title: string;
    departmentId: string;
    parentAgentId?: string;
    milestone?: string;
    status?: TaskStatus;
    priority?: TaskPriority;
    acceptedByDirector?: boolean;
    dependsOn?: string[];
    skillIds?: string[];
    description?: string;
    acceptanceCriteria?: string[];
    reviewPolicy?: TaskReviewPolicy;
    verificationChecks?: TaskCheck[];
    autonomy?: AutonomousTaskScope;
    autonomousAttempts?: number;
    autonomousFailure?: string;
  }): Promise<StudioTask> {
    const departmentId = assertDepartmentId(input.departmentId);
    if (input.skillIds !== undefined) validateSkillIds(input.skillIds);
    if (input.reviewPolicy === 'technical' && (!input.verificationChecks?.length || !input.acceptanceCriteria?.length)) {
      throw new Error('Aceite técnico exige critérios e verificações definidos.');
    }
    const defaultParent: DepartmentId = departmentId === 'tech-lead' ? 'ops-watcher' : 'tech-lead';
    const parentAgentId = input.parentAgentId ? assertDepartmentId(input.parentAgentId) : undefined;
    const board = await readJson<TaskBoardFile>(this.tasksPath);
    const timestamp = nowIso();

    if (input.id) {
      const idx = board.tasks.findIndex((t) => t.id === input.id);
      if (idx >= 0) {
        const current = board.tasks[idx]!;
        if (input.autonomy !== undefined) throw new Error('O escopo autônomo não pode ser alterado.');
        if ((input.autonomousAttempts !== undefined || input.autonomousFailure !== undefined) && !current.autonomy) {
          throw new Error('A tarefa não possui execução autônoma.');
        }
        if (input.autonomousAttempts !== undefined && (input.autonomousAttempts !== (current.autonomousAttempts ?? 0) + 1 || input.autonomousAttempts > 3)) {
          throw new Error('Limite de tentativas autônomas atingido.');
        }
        if (input.skillIds !== undefined && current.status !== 'backlog') {
          throw new Error('Selecione as skills antes de iniciar a tarefa.');
        }
        if (
          current.deliveries?.length &&
          ((input.reviewPolicy !== undefined && input.reviewPolicy !== current.reviewPolicy) ||
            (input.verificationChecks !== undefined &&
              JSON.stringify(input.verificationChecks) !== JSON.stringify(current.verificationChecks)) ||
            (input.acceptanceCriteria !== undefined &&
              JSON.stringify(input.acceptanceCriteria) !== JSON.stringify(current.acceptanceCriteria)))
        ) {
          throw new Error('Os critérios de revisão não podem mudar após a primeira entrega.');
        }
        if (input.status === 'done' && current.status !== 'done') {
          throw new Error('Use a revisão técnica ou a aprovação do Diretor para concluir esta tarefa.');
        }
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
          ...(input.skillIds !== undefined ? { skillIds: input.skillIds } : {}),
          ...(input.autonomousAttempts !== undefined ? { autonomousAttempts: input.autonomousAttempts } : {}),
          ...(input.autonomousFailure !== undefined ? { autonomousFailure: input.autonomousFailure.slice(0, 1200) } : {}),
          lastHeartbeatAt: timestamp,
          description: input.description ?? current.description,
          acceptanceCriteria: input.acceptanceCriteria ?? current.acceptanceCriteria,
          reviewPolicy: input.reviewPolicy ?? current.reviewPolicy,
          verificationChecks: input.verificationChecks ?? current.verificationChecks,
          updatedAt: timestamp,
        };
        board.tasks[idx] = updated;
        board.updatedAt = timestamp;
        await writeJson(this.tasksPath, board);
        return updated;
      }
    }

    if (input.status === 'done') throw new Error('Crie a tarefa no backlog e conclua pela revisão.');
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
      ...(input.skillIds !== undefined ? { skillIds: input.skillIds } : {}),
      lastHeartbeatAt: timestamp,
      description: input.description ?? '',
      acceptanceCriteria: input.acceptanceCriteria ?? [],
      reviewPolicy: input.reviewPolicy,
      verificationChecks: input.verificationChecks,
      ...(input.autonomy ? { autonomy: input.autonomy } : {}),
      updatedAt: timestamp,
    };
    board.tasks.push(created);
    board.updatedAt = timestamp;
    await writeJson(this.tasksPath, board);
    return created;
  }

  private async submitTaskDeliveryUnlocked(taskId: string, files: string[], execution?: TaskDelivery['execution']): Promise<StudioTask> {
    const fingerprint = await fingerprintTaskFiles(this.repoRoot, files);
    const board = await readJson<TaskBoardFile>(this.tasksPath);
    const task = board.tasks.find((item) => item.id === taskId);
    if (!task || !['in_progress', 'review'].includes(task.status)) throw new Error('Tarefa não está em execução ou revisão.');
    if (task.autonomy && files.some((file) => !task.autonomy!.targetFiles.includes(file.replace(/\\/g, '/')))) {
      throw new Error('A entrega contém arquivos fora do escopo autônomo.');
    }
    const last = task.deliveries?.at(-1);
    if (last && !last.review && last.fingerprint === fingerprint) return task;
    if (last && (!last.review || last.review.outcome === 'director_required')) {
      throw new Error('A entrega anterior precisa ser resolvida antes de reenviar.');
    }
    const timestamp = nowIso();
    task.deliveries = [...(task.deliveries ?? []), { id: randomUUID(), submittedAt: timestamp, files: [...new Set(files)], fingerprint, execution }];
    task.status = 'review';
    task.updatedAt = board.updatedAt = timestamp;
    await writeJson(this.tasksPath, board);
    const dept = (await this.readOrgChart()).departments.find((item) => item.id === task.departmentId);
    if (dept?.activeTaskId === task.id && dept.status === 'working') await this.updateDepartmentStatus(dept.id, 'reviewing');
    return task;
  }

  private async reviewTaskDeliveryUnlocked(taskId: string, deliveryId: string, checks: TaskCheckResult[], assessment?: TaskAssessment): Promise<StudioTask> {
    const initial = (await this.readTasks()).find((item) => item.id === taskId);
    const delivery = initial?.deliveries?.at(-1);
    if (!initial || initial.status !== 'review' || !delivery || delivery.id !== deliveryId || delivery.review) {
      throw new Error('Entrega não está pendente de revisão.');
    }
    const fingerprint = await fingerprintTaskFiles(this.repoRoot, delivery.files);
    const board = await readJson<TaskBoardFile>(this.tasksPath);
    const task = board.tasks.find((item) => item.id === taskId);
    const current = task?.deliveries?.at(-1);
    if (!task || task.status !== 'review' || !current || current.id !== deliveryId || current.review) {
      throw new Error('A entrega mudou durante a revisão.');
    }
    const required = [...new Set(task.verificationChecks ?? [])];
    const complete = required.length > 0 && required.every((name) => checks.some((result) => result.check === name));
    let outcome: 'approved' | 'changes_requested' | 'director_required';
    let reason: string;
    if (task.reviewPolicy !== 'technical' || !task.acceptanceCriteria.length || !complete) {
      outcome = 'director_required';
      reason = 'Faltam política técnica, critérios ou verificações aplicáveis para aceite automático.';
    } else if (fingerprint !== current.fingerprint || required.some((name) => checks.find((result) => result.check === name)?.exitCode !== 0)) {
      const retries = (task.deliveries ?? []).filter((item) => item.review?.outcome === 'changes_requested').length;
      outcome = retries >= 2 ? 'director_required' : 'changes_requested';
      const failed = required.filter((name) => checks.find((result) => result.check === name)?.exitCode !== 0);
      reason = fingerprint !== current.fingerprint ? 'O conteúdo mudou após a entrega.' : `Verificações com falha: ${failed.join(', ')}.`;
      if (outcome === 'director_required') reason += ' Limite de tentativas automáticas atingido.';
    } else if (task.autonomy && !assessment) {
      throw new Error('A tarefa autônoma exige revisão do Tech Lead.');
    } else if (task.autonomy && assessment?.decision !== 'approve') {
      const retries = (task.deliveries ?? []).filter((item) => item.review?.outcome === 'changes_requested').length;
      outcome = assessment?.decision === 'changes_requested' && retries < 2 ? 'changes_requested' : 'director_required';
      reason = assessment?.reason.slice(0, 1200) || 'Revisão do Tech Lead exige decisão do Diretor.';
    } else {
      outcome = 'approved';
      reason = task.autonomy ? 'Verificações técnicas e revisão do Tech Lead aprovadas.' : 'Verificações técnicas independentes passaram para o conteúdo entregue.';
    }
    const timestamp = nowIso();
    current.review = { outcome, reviewer: 'qa-engineer', reviewedAt: timestamp, reason, checks };
    task.status = outcome === 'approved' ? 'done' : outcome === 'changes_requested' ? 'backlog' : 'review';
    task.updatedAt = board.updatedAt = timestamp;
    await writeJson(this.tasksPath, board);
    const dept = (await this.readOrgChart()).departments.find((item) => item.id === task.departmentId);
    if (dept?.activeTaskId === task.id && dept.status === 'reviewing' && outcome !== 'director_required') {
      await this.updateDepartmentStatus(dept.id, 'idle', { activeTaskId: null, activeConversationId: null });
    }
    return task;
  }

  private async approveTaskByDirectorUnlocked(taskId: string): Promise<StudioTask> {
    const board = await readJson<TaskBoardFile>(this.tasksPath);
    const task = board.tasks.find((item) => item.id === taskId);
    if (!task || task.status !== 'review') throw new Error('Tarefa não está em revisão.');
    task.status = 'done';
    const timestamp = nowIso();
    task.directorApproval = { approvedAt: timestamp };
    task.updatedAt = board.updatedAt = timestamp;
    await writeJson(this.tasksPath, board);
    const dept = (await this.readOrgChart()).departments.find((item) => item.id === task.departmentId);
    if (dept?.activeTaskId === task.id && dept.status === 'reviewing') {
      await this.updateDepartmentStatus(dept.id, 'idle', { activeTaskId: null, activeConversationId: null });
    }
    const inbox = await readJson<InboxFile>(this.inboxPath);
    const pending = inbox.items.filter((item) => item.status === 'open' && item.title === `[Revisão] ${taskId} precisa de decisão`);
    if (pending.length) {
      for (const item of pending) { item.status = 'approved'; item.directorReply = 'Tarefa aprovada pelo Diretor.'; item.resolvedAt = timestamp; }
      inbox.updatedAt = timestamp;
      await writeJson(this.inboxPath, inbox);
    }
    return task;
  }

  private async configureTaskReviewUnlocked(taskId: string, policy: TaskReviewPolicy, checks: TaskCheck[]): Promise<StudioTask> {
    const board = await readJson<TaskBoardFile>(this.tasksPath);
    const task = board.tasks.find((item) => item.id === taskId);
    if (!task || task.status === 'done') throw new Error('Tarefa inexistente ou concluída.');
    if (policy === 'technical' && (!checks.length || !task.acceptanceCriteria.length)) {
      throw new Error('Aceite técnico exige critérios e verificações definidos.');
    }
    if (task.deliveries?.length) throw new Error('Configure a revisão antes da primeira entrega.');
    task.reviewPolicy = policy;
    task.verificationChecks = [...new Set(checks)];
    task.updatedAt = board.updatedAt = nowIso();
    await writeJson(this.tasksPath, board);
    return task;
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
    const blockedDependencies: BacklogAuditReport['blockedDependencies'] = [];
    const byId = new Map(board.tasks.map((task) => [task.id, task]));
    const dependencyProblem = (id: string, visiting: Set<string>): string | null => {
      const task = byId.get(id);
      if (!task) return `Dependência inexistente: ${id}`;
      if (task.status === 'done') return null;
      if (visiting.has(id)) return `Ciclo de dependências em ${id}`;
      const next = new Set(visiting).add(id);
      for (const dep of task.dependsOn ?? []) {
        const problem = dependencyProblem(dep, next);
        if (problem) return problem;
      }
      return null;
    };

    for (const task of board.tasks) {
      if (!task.parentAgentId) {
        missingParent.push(task.id);
      }
      if (task.status === 'backlog') {
        const deps = task.dependsOn ?? [];
        const problem = dependencyProblem(task.id, new Set());
        if (problem) { blockedDependencies.push({ taskId: task.id, reason: problem }); continue; }
        const allDepsMet = deps.every((depId) => {
          const st = statusById.get(depId);
          return st === 'done';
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
      blockedDependencies,
      summary,
    };
  }

  private async deleteTaskUnlocked(taskId: string): Promise<boolean> {
    const board = await readJson<TaskBoardFile>(this.tasksPath);
    const before = board.tasks.length;
    board.tasks = board.tasks.filter((t) => t.id !== taskId);
    if (board.tasks.length === before) return false;
    board.updatedAt = nowIso();
    await writeJson(this.tasksPath, board);
    return true;
  }

  private async postInboxItemUnlocked(input: {
    type: InboxItemType;
    departmentId: string;
    title: string;
    summary: string;
    options?: string[];
    proposedIdentityRule?: string;
    pauseDepartment?: boolean;
  }): Promise<InboxItem> {
    const departmentId = assertDepartmentId(input.departmentId);
    const inboxFile = await readJson<InboxFile>(this.inboxPath);
    if (input.type === 'self-improvement' && input.proposedIdentityRule) {
      const normalizedRule = input.proposedIdentityRule.trim().toLowerCase();
      const existing = inboxFile.items.find(
        (item) =>
          item.departmentId === departmentId &&
          item.type === 'self-improvement' &&
          (item.status === 'open' || item.status === 'approved') &&
          (item.proposedIdentityRule ?? '').trim().toLowerCase() === normalizedRule,
      );
      if (existing) {
        return existing;
      }
    }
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
    if (input.pauseDepartment !== false) await this.updateDepartmentStatus(departmentId, 'waiting_director');
    return item;
  }

  private async resolveInboxItemUnlocked(input: {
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

  private async postShowcaseUnlocked(input: {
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

  private async reviewShowcaseUnlocked(input: {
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
    }
    // Approved showcases no longer enqueue a meta-event for ops-watcher:
    // Cronos runs deterministically in Tier 0 and already checks unblocked backlog every cycle.

    return { item, dispatchItem };
  }

  private async saveArchitectSpecUnlocked(
    taskId: string,
    input: { authoredBy?: string; targetFiles: string[]; plan: string },
  ): Promise<StudioTask> {
    if (!input.plan.trim() || !input.targetFiles.length) throw new Error('Spec exige plano e ao menos um arquivo-alvo.');
    if (input.targetFiles.some((f) => !f.trim() || f.includes('..') || path.isAbsolute(f))) throw new Error('Arquivo-alvo inválido na spec.');
    const board = await readJson<TaskBoardFile>(this.tasksPath);
    const task = board.tasks.find((t) => t.id === taskId);
    if (!task || task.status === 'done') throw new Error('Tarefa inexistente ou concluída.');
    const spec: ArchitectSpec = {
      authoredBy: input.authoredBy?.trim() || 'Orion (Maestro)',
      authoredAt: nowIso(),
      targetFiles: [...new Set(input.targetFiles.map((f) => f.replace(/\\/g, '/')))].slice(0, 12),
      plan: input.plan.trim().slice(0, 4000),
    };
    task.architectSpec = spec;
    task.updatedAt = board.updatedAt = nowIso();
    await writeJson(this.tasksPath, board);
    return task;
  }

  private async createFeaturePipelineUnlocked(input: {
    templateId: PipelineTemplateId;
    slug: string;
    titlePrefix: string;
    milestone?: string;
    summary: string;
  }): Promise<StudioTask[]> {
    const org = await readJson<OrgChart>(this.orgPath);
    const defs = buildFeaturePipelineTasks({ ...input, milestone: input.milestone ?? org.currentMilestone });
    const out: StudioTask[] = [];
    for (const def of defs) {
      const existing = (await readJson<TaskBoardFile>(this.tasksPath)).tasks.find((t) => t.id === def.id);
      if (existing) { out.push(existing); continue; }
      out.push(await this.upsertTaskUnlocked({
        id: def.id, title: def.title, departmentId: def.departmentId, parentAgentId: def.parentAgentId,
        milestone: def.milestone, priority: def.priority, acceptedByDirector: true, dependsOn: def.dependsOn,
        skillIds: def.skillIds, description: def.description, acceptanceCriteria: def.acceptanceCriteria,
        reviewPolicy: def.reviewPolicy, verificationChecks: def.verificationChecks,
      }));
    }
    return out;
  }

  private async consolidateDepartmentMemoryUnlocked(departmentId: string): Promise<void> {
    const id = assertDepartmentId(departmentId);
    const archiveDir = path.join(this.studioDir, 'archive', 'memory');
    const stamp = nowIso().slice(0, 10);
    const memPath = this.deptFile(id, 'MEMORY.md');
    const memory = await readTextSafe(memPath);
    if (memory) {
      const { active, evicted } = consolidateMemoryText(memory);
      if (evicted.length) {
        await fs.mkdir(archiveDir, { recursive: true });
        await fs.appendFile(path.join(archiveDir, `${id}-memory-archive.md`), `\n## Arquivado em ${stamp}\n\n${evicted.join('\n\n')}\n`, 'utf-8');
        await fs.writeFile(memPath, active, 'utf-8');
      }
    }
    const retroPath = this.deptFile(id, 'RETROSPECTIVES.md');
    const retro = await readTextSafe(retroPath);
    if (retro) {
      const { active, evicted } = consolidateRetroText(retro);
      if (evicted.length) {
        await fs.mkdir(archiveDir, { recursive: true });
        await fs.appendFile(path.join(archiveDir, `${id}-retrospectives-archive.md`), `\n<!-- arquivado em ${stamp} -->\n\n${evicted.join('\n\n')}\n`, 'utf-8');
        await fs.writeFile(retroPath, active, 'utf-8');
      }
    }
  }

  private async logLearningUnlocked(input: {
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

    if (memoryUpdated || retrospectiveUpdated) await this.consolidateDepartmentMemoryUnlocked(departmentId);
    return { memoryUpdated, retrospectiveUpdated };
  }

  private async updateDepartmentStatusUnlocked(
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

  private async saveDepartmentDocUnlocked(input: {
    departmentId: string;
    doc: 'identity' | 'memory';
    content: string;
  }): Promise<void> {
    const deptId = assertDepartmentId(input.departmentId);
    const fileName = input.doc === 'identity' ? 'IDENTITY.md' : 'MEMORY.md';
    await fs.writeFile(this.deptFile(deptId, fileName), input.content, 'utf-8');
  }
}
