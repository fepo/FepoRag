export type DepartmentId =
  | 'tech-lead'
  | 'core-engineer'
  | 'art-tech'
  | 'ui-designer'
  | 'game-designer'
  | 'qa-engineer';

export type DepartmentStatus = 'idle' | 'working' | 'waiting_director' | 'reviewing';

export interface DepartmentConfig {
  id: DepartmentId;
  agentName: string;
  title: string;
  emoji: string;
  color: string;
  status: DepartmentStatus;
  mission: string;
  ownedPaths: string[];
  restrictedPaths: string[];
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
  milestone: string;
  status: TaskStatus;
  priority: TaskPriority;
  description: string;
  acceptanceCriteria: string[];
  updatedAt?: string;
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

export interface DepartmentDocs {
  identity: string;
  memory: string;
  retrospectives: string;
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
}
