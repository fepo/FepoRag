export type DepartmentId =
  | 'tech-lead'
  | 'core-engineer'
  | 'art-tech'
  | 'ui-designer'
  | 'game-designer'
  | 'qa-engineer'
  | 'ops-watcher'
  | 'repo-auditor'
  | 'ux-reviewer';

export type DepartmentStatus = 'idle' | 'working' | 'waiting_director' | 'reviewing';

export type ModelTier = 'flash_lite' | 'flash' | 'pro';

export interface DepartmentConfig {
  id: DepartmentId;
  agentName: string;
  title: string;
  emoji: string;
  color: string;
  status: DepartmentStatus;
  defaultModelTier?: ModelTier;
  delegatesTo?: string[];
  activeConversationId?: string | null;
  activeTaskId?: string | null;
  mission: string;
  ownedPaths: string[];
  restrictedPaths: string[];
}

export interface RecentFileTouch {
  relativePath: string;
  bytes: number;
  modifiedAt: string;
  modifiedSecondsAgo: number;
}

export type ProofState = 'verified_active' | 'recent' | 'stalled_warning' | 'idle';

export interface LiveDepartmentActivity {
  departmentId: DepartmentId;
  proofState: ProofState;
  conversationId: string | null;
  transcriptPath: string | null;
  transcriptSteps: number;
  lastStepStatus: string | null;
  lastStepAt: string | null;
  lastStepSecondsAgo: number | null;
  lastActionSnippet: string | null;
  recentFiles: RecentFileTouch[];
}

export interface OrgChart {
  studioName: string;
  director: string;
  currentMilestone: string;
  autonomyMode: string;
  selfImprovementMode: string;
  departments: DepartmentConfig[];
}

export type TaskStatus = 'backlog' | 'in_progress' | 'review' | 'done';
export type TaskPriority = 'low' | 'medium' | 'high';

export interface StudioTask {
  id: string;
  title: string;
  departmentId: DepartmentId;
  parentAgentId?: DepartmentId;
  milestone: string;
  status: TaskStatus;
  priority: TaskPriority;
  acceptedByDirector?: boolean;
  dependsOn?: string[];
  lastHeartbeatAt?: string;
  description: string;
  acceptanceCriteria: string[];
  updatedAt?: string;
}

export interface BacklogAuditReport {
  auditedAt: string;
  readyToStart: string[];
  activeProtected: string[];
  needsReview: string[];
  missingParent: string[];
  stalled: string[];
  summary: string;
}

export interface TaskBoardFile {
  updatedAt: string;
  tasks: StudioTask[];
}

export type InboxItemType = 'question' | 'approval' | 'self-improvement';
export type InboxItemStatus = 'open' | 'approved' | 'rejected' | 'answered';

export interface InboxItem {
  id: string;
  type: InboxItemType;
  status: InboxItemStatus;
  departmentId: DepartmentId;
  createdAt: string;
  title: string;
  summary: string;
  options?: string[];
  proposedIdentityRule?: string | null;
  directorReply?: string | null;
  resolvedAt?: string | null;
}

export interface InboxFile {
  updatedAt: string;
  items: InboxItem[];
}

export type ShowcaseStatus = 'pending_review' | 'approved' | 'changes_requested';

export interface ShowcaseItem {
  id: string;
  milestone: string;
  departmentId: DepartmentId;
  title: string;
  summary: string;
  status: ShowcaseStatus;
  createdAt: string;
  previewFiles: string[];
  previewUrl?: string | null;
  directorFeedback?: string | null;
}

export interface ShowcaseFile {
  updatedAt: string;
  items: ShowcaseItem[];
}

export type DispatchEventKind =
  | 'inbox_resolved'
  | 'showcase_reviewed'
  | 'task_ready'
  | 'director_directive'
  | 'task_created';

export type DispatchStatus = 'pending' | 'dispatched' | 'skipped' | 'failed';

export interface DispatchQueueItem {
  id: string;
  kind: DispatchEventKind;
  createdAt: string;
  departmentId: DepartmentId;
  taskId?: string | null;
  sourceId?: string | null;
  summary: string;
  preferredModel?: ModelTier | null;
  status: DispatchStatus;
  dispatchedAt?: string | null;
  conversationId?: string | null;
  note?: string | null;
}

export interface DispatchQueueFile {
  updatedAt: string;
  paused: boolean;
  items: DispatchQueueItem[];
}

export interface DepartmentDocs {
  identity: string;
  memory: string;
  retrospectives: string;
}

export type StudioStateScope = 'summary' | 'department' | 'full';

export interface StudioSummaryState {
  scope: 'summary';
  repoRoot: string;
  studioUpdatedAt: string;
  currentMilestone: string;
  paused: boolean;
  departments: Array<{
    id: DepartmentId;
    agentName: string;
    status: DepartmentStatus;
    activeTaskId: string | null;
    activeConversationId: string | null;
  }>;
  tasks: Array<{
    id: string;
    title: string;
    departmentId: DepartmentId;
    parentAgentId?: DepartmentId;
    status: TaskStatus;
    priority: TaskPriority;
    dependsOn: string[];
  }>;
  openInbox: InboxItem[];
  pendingShowcases: ShowcaseItem[];
  pendingDispatches: DispatchQueueItem[];
}

export interface DepartmentScopedState {
  scope: 'department';
  repoRoot: string;
  studioUpdatedAt: string;
  currentMilestone: string;
  department: DepartmentConfig;
  docs: DepartmentDocs;
  liveActivity: LiveDepartmentActivity;
  tasks: StudioTask[];
  openInbox: InboxItem[];
  pendingShowcases: ShowcaseItem[];
  pendingDispatches: DispatchQueueItem[];
}

export interface StudioState {
  repoRoot: string;
  studioUpdatedAt: string;
  orgChart: OrgChart;
  charter: string;
  tasks: StudioTask[];
  inbox: InboxItem[];
  showcases: ShowcaseItem[];
  departmentDocs: Record<DepartmentId, DepartmentDocs>;
  liveActivity: Record<DepartmentId, LiveDepartmentActivity>;
  dispatchQueue?: DispatchQueueFile;
}
