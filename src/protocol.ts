import type {
  BootstrapState,
  LaunchPayload,
  LaunchResult,
  SkillSyncTargetStatus,
  StateChangedPayload
} from './types'

export {}

declare module 'orca' {
  interface PluginRequests {
    'work.bootstrap': {
      input: Record<string, never>
      output: BootstrapState
    }
    'work.launch': {
      input: LaunchPayload
      output: LaunchResult
    }
    'work.takeover.return': {
      input: { worktreeId: string; targetParentId?: string | null }
      output: { ok: boolean; message: string; returnedChildren: number; stillBotOwned?: boolean }
    }
    'work.takeover.returnBatch': {
      input: { worktreeIds: string[] }
      output: {
        ok: boolean
        returned: number
        failed: number
        stillBotOwnedCount?: number
        message: string
      }
    }
    'work.takeover.keep': {
      input: { worktreeId: string }
      output: { ok: boolean }
    }
    'work.workspace.open': {
      input: { workspaceId: string }
      output: { opened: boolean }
    }
    'work.skill.status': {
      input: Record<string, never>
      output: { sourceHash: string; targets: SkillSyncTargetStatus[] }
    }
    'work.skill.sync': {
      input: { targets?: string[] }
      output: { synced: SkillSyncTargetStatus[]; targets?: SkillSyncTargetStatus[] }
    }
    'work.ui.selectTab': {
      input: { tab: 'launcher' | 'takeovers' | 'skill' }
      output: { ok: true; tab: string }
    }
  }

  interface PluginPanelEvents {
    'work.stateChanged': StateChangedPayload
    'work.selectTab': { tab: 'launcher' | 'takeovers' | 'skill' }
  }
}
