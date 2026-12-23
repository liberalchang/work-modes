export type WorkMode = 'quick' | 'op' | 'take'

export type MultiLineStrategy = 'temp-branch' | 'pool'

export type DispatchTarget = 'bot' | 'active-terminal'

export type TakeoverTargetMode = 'new' | 'master' | 'existing'

export type ProjectSummary = {
  id: string
  name: string
  kind: 'git' | 'folder'
  hostId: string | null
  path: string
  hidden?: boolean
}

export type WorkspaceSummary = {
  id: string
  kind: 'worktree' | 'folder'
  name: string
  project: string | null
  projectId: string | null
  path: string
  branch: string | null
  hostId: string | null
  isMainWorktree?: boolean
  parentWorktreeId?: string | null
  selector?: string
}

export type BotSummary = {
  id: string
  name: string
  agent: string
  paused: boolean
  specialty?: string
  folderName?: string | null
  worktreeId?: string | null
}

export type AgentSummary = {
  id: string
  name: string
  isDefault: boolean
}

export type TakeoverRecord = {
  worktreeId: string
  selector: string
  displayName: string
  branch: string
  path: string
  repoId: string | null
  projectName: string
  botName: string
  botWorktreeId: string
  originParentWorktreeId: string | null
  originParentLabel: string
  childWorktreeIds: string[]
  kept: boolean
  source: 'tracked' | 'discovered'
  recordedAt: number | null
  isMainWorktree: boolean
  isStale: boolean
  staleReason?: string | null
  hasHostSidebarActivity?: boolean
  linkedPrState?: string | null
  botOwnerLocked?: boolean
}

export type SkillSyncStatusKind = 'installed' | 'outdated' | 'missing'

export type SkillSyncTargetStatus = {
  id: string
  label: string
  dest: string
  status: SkillSyncStatusKind
  sourceHash: string | null
  targetHash: string | null
  fileCount: number
}

export type WorkModesSettings = {
  defaultBot: string
  defaultMultiAgents: string
  multiLineStrategy: MultiLineStrategy
  autoRemoveCandidateWorktrees: boolean
  skillSyncTargets: string
}

export type LaunchPayload = {
  mode: WorkMode
  requirement: string
  projectId?: string | null
  projectName?: string | null
  multiLine?: boolean
  agents?: string[]
  strategy?: MultiLineStrategy
  takeoverTarget?: TakeoverTargetMode
  existingWorktreeId?: string | null
  existingWorktreeLabel?: string | null
  botName?: string | null
  dispatchTarget?: DispatchTarget
  localCoordinator?: boolean
}

export type PreparedWorktreeInfo = {
  worktreeId: string
  selector: string
  branch: string
  path: string
  name: string
  agent?: string
  reused?: boolean
}

export type LaunchResult = {
  ok: boolean
  command: string
  dispatchTarget: DispatchTarget
  message: string
  targetBot?: string | null
  terminalId?: string | null
  taskWorktreeId?: string | null
  taskWorktreeSelector?: string | null
  preparedCandidates?: PreparedWorktreeInfo[]
}

export type BootstrapState = {
  projects: ProjectSummary[]
  workspaces: WorkspaceSummary[]
  activeWorkspaceId: string | null
  activeTerminalId: string | null
  bots: BotSummary[]
  agents: AgentSummary[]
  takeovers: TakeoverRecord[]
  skillSourceHash: string | null
  skillTargets: SkillSyncTargetStatus[]
  settings: WorkModesSettings
  warnings: string[]
}

export type StateChangedPayload = {
  takeovers: TakeoverRecord[]
  skillTargets: SkillSyncTargetStatus[]
  activeWorkspaceId: string | null
}
