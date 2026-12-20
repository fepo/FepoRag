export type DepartmentId =
  | 'tech-lead'
  | 'core-engineer'
  | 'art-tech'
  | 'pixel-artist'
  | 'ui-designer'
  | 'audio-designer'
  | 'game-designer'
  | 'item-designer'
  | 'world-builder'
  | 'qa-engineer'
  | 'ops-watcher'
  | 'repo-auditor'
  | 'ux-reviewer'
  | 'playtester';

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
export type TaskCheck = 'typecheck' | 'test' | 'validate:content' | 'qa' | 'playtest';
export type TaskReviewPolicy = 'technical' | 'director';

export interface TaskCheckResult {
  check: TaskCheck;
  exitCode: number | null;
  durationMs: number;
}

export interface AutonomousTaskScope {
  planId: string;
  targetFiles: string[];
}

export interface TaskAssessment {
  decision: 'approve' | 'changes_requested' | 'director_required';
  reason: string;
}

export interface TaskDelivery {
  id: string;
  submittedAt: string;
  files: string[];
  fingerprint: string;
  execution?: { executor: 'codex' | 'ollama'; durationMs: number; routingEstimatedUsd: number; routingInputTokens: number; routingOutputTokens: number; handoffSummary?: string; model?: string; localInputTokens?: number; localOutputTokens?: number; stepsUsed?: number };
  review?: {
    outcome: 'approved' | 'changes_requested' | 'director_required';
    reviewer: 'qa-engineer';
    reviewedAt: string;
    reason: string;
    checks: TaskCheckResult[];
  };
}

export interface ArchitectSpec {
  authoredBy: string;
  authoredAt: string;
  targetFiles: string[];
  plan: string;
}

export type PipelineTemplateId = 'new_class' | 'new_map_ring' | 'new_item_set' | 'visual_polish' | 'bugfix_simulation';

export interface PipelineTemplateInfo {
  id: PipelineTemplateId;
  title: string;
  description: string;
  stages: string[];
}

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
  skillIds?: string[];
  lastHeartbeatAt?: string;
  description: string;
  acceptanceCriteria: string[];
  reviewPolicy?: TaskReviewPolicy;
  verificationChecks?: TaskCheck[];
  autonomy?: AutonomousTaskScope;
  architectSpec?: ArchitectSpec;
  autonomousAttempts?: number;
  autonomousFailure?: string;
  deliveries?: TaskDelivery[];
  directorApproval?: { approvedAt: string };
  updatedAt?: string;
}

export interface BacklogAuditReport {
  auditedAt: string;
  readyToStart: string[];
  activeProtected: string[];
  needsReview: string[];
  missingParent: string[];
  stalled: string[];
  blockedDependencies: Array<{ taskId: string; reason: string }>;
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
  lastCycle?: { ranAt: string; reviewedTasks: string[]; actions: number };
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

export type AgentMessageKind =
  | 'contract_request'
  | 'bug_report'
  | 'asset_request'
  | 'handoff_note'
  | 'tech_escalation'
  | 'answer';

export type AgentMessageStatus = 'open' | 'resolved';

export interface AgentMessage {
  id: string;
  from: DepartmentId;
  to: DepartmentId;
  kind: AgentMessageKind;
  status: AgentMessageStatus;
  taskId?: string | null;
  title: string;
  body: string;
  files?: string[];
  createdAt: string;
  resolvedAt?: string | null;
  reply?: string | null;
}

export interface AgentMessagesFile {
  updatedAt: string;
  messages: AgentMessage[];
}

export type RoadmapEpicStatus = 'planned' | 'active' | 'done';

export interface RoadmapEpic {
  id: string;
  milestone: string;
  title: string;
  status: RoadmapEpicStatus;
  approvedByDirector: boolean;
  goals: string[];
  departments: DepartmentId[];
  definitionOfDone: string[];
}

export interface RoadmapFile {
  updatedAt: string;
  currentMilestone: string;
  epics: RoadmapEpic[];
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
  agentMessages?: AgentMessage[];
}
