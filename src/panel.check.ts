import { defineCheck, hostError } from 'orca/testing'
import type { BootstrapState } from './types'

const BASE_SETTINGS = {
  defaultBot: 'chief',
  defaultMultiAgents: 'claude,codex',
  multiLineStrategy: 'temp-branch' as const,
  autoRemoveCandidateWorktrees: true,
  skillSyncTargets: 'agents,claude'
}

const EMPTY_BOOTSTRAP: BootstrapState = {
  projects: [],
  workspaces: [],
  activeWorkspaceId: null,
  activeTerminalId: null,
  bots: [],
  agents: [],
  takeovers: [],
  skillSourceHash: 'abc123',
  skillTargets: [
    {
      id: 'agents',
      label: '~/.agents/skills (work* 5 技能)',
      dest: '/tmp/agents/skills',
      status: 'missing',
      sourceHash: 'abc123',
      targetHash: null,
      fileCount: 0
    }
  ],
  settings: BASE_SETTINGS,
  warnings: []
}

const POPULATED_BOOTSTRAP: BootstrapState = {
  projects: [
    {
      id: 'repo-1',
      name: 'demo-app',
      kind: 'git',
      hostId: 'local',
      path: '/work/demo-app'
    },
    {
      id: 'folder-1',
      name: 'product-notes',
      kind: 'folder',
      hostId: 'local',
      path: '/work/product-notes'
    }
  ],
  workspaces: [
    {
      id: 'ws-main',
      kind: 'worktree',
      name: 'main',
      project: 'demo-app',
      projectId: 'repo-1',
      path: '/work/demo-app',
      branch: 'main',
      hostId: 'local',
      isMainWorktree: true,
      parentWorktreeId: null,
      selector: 'id:repo-1::/work/demo-app'
    },
    {
      id: 'ws-feat',
      kind: 'worktree',
      name: 'feat-auth',
      project: 'demo-app',
      projectId: 'repo-1',
      path: '/work/demo-app-feat-auth',
      branch: 'feat/auth',
      hostId: 'local',
      isMainWorktree: false,
      parentWorktreeId: 'repo-1::/work/demo-app',
      selector: 'id:repo-1::/work/demo-app-feat-auth'
    }
  ],
  activeWorkspaceId: 'ws-main',
  activeTerminalId: 'term-1',
  bots: [
    {
      id: 'bot-1',
      name: 'chief',
      agent: 'codex',
      paused: false,
      folderName: 'bot-chief',
      worktreeId: 'folder:bot-1'
    }
  ],
  agents: [
    { id: 'claude', name: 'Claude', isDefault: false },
    { id: 'codex', name: 'Codex', isDefault: true }
  ],
  takeovers: [],
  skillSourceHash: 'abc123',
  skillTargets: [
    {
      id: 'agents',
      label: '~/.agents/skills (work* 5 技能)',
      dest: '/tmp/agents/skills',
      status: 'installed',
      sourceHash: 'abc123',
      targetHash: 'abc123',
      fileCount: 7
    },
    {
      id: 'claude',
      label: '~/.claude/skills (work* 5 技能)',
      dest: '/tmp/claude/skills',
      status: 'outdated',
      sourceHash: 'abc123',
      targetHash: 'old999',
      fileCount: 3
    }
  ],
  settings: BASE_SETTINGS,
  warnings: []
}

const ACTIVE_TAKEOVERS_BOOTSTRAP: BootstrapState = {
  ...POPULATED_BOOTSTRAP,
  takeovers: [
    {
      worktreeId: 'repo-1::/work/demo-app-task-rate-limit',
      selector: 'id:repo-1::/work/demo-app-task-rate-limit',
      displayName: 'task-rate-limit',
      branch: 'task/rate-limit',
      path: '/work/demo-app-task-rate-limit',
      repoId: 'repo-1',
      projectName: 'demo-app',
      botName: 'chief',
      botWorktreeId: 'folder:bot-1',
      originParentWorktreeId: 'repo-1::/work/demo-app',
      originParentLabel: 'demo-app / main',
      childWorktreeIds: ['repo-1::/work/ml-claude-1'],
      kept: false,
      source: 'tracked',
      recordedAt: 1700000000000,
      isMainWorktree: false,
      isStale: false,
      staleReason: null,
      hasHostSidebarActivity: true,
      linkedPrState: 'OPEN',
      botOwnerLocked: false
    },
    {
      worktreeId: 'repo-1::/work/demo-app-task-bot-locked',
      selector: 'id:repo-1::/work/demo-app-task-bot-locked',
      displayName: 'task-bot-locked',
      branch: 'task/bot-locked',
      path: '/work/demo-app-task-bot-locked',
      repoId: 'repo-1',
      projectName: 'demo-app',
      botName: 'chief',
      botWorktreeId: 'folder:bot-1',
      originParentWorktreeId: 'repo-1::/work/demo-app',
      originParentLabel: 'demo-app / main',
      childWorktreeIds: [],
      kept: false,
      source: 'discovered',
      recordedAt: null,
      isMainWorktree: false,
      isStale: false,
      staleReason: null,
      hasHostSidebarActivity: true,
      linkedPrState: null,
      botOwnerLocked: true
    },
    {
      worktreeId: 'repo-1::/work/demo-app-pr12-merged',
      selector: 'id:repo-1::/work/demo-app-pr12-merged',
      displayName: 'feat-old-pr12',
      branch: 'feat/old-pr12',
      path: '/work/demo-app-pr12-merged',
      repoId: 'repo-1',
      projectName: 'demo-app',
      botName: 'chief',
      botWorktreeId: 'folder:bot-1',
      originParentWorktreeId: 'repo-1::/work/demo-app',
      originParentLabel: 'demo-app / main',
      childWorktreeIds: [],
      kept: false,
      source: 'discovered',
      recordedAt: null,
      isMainWorktree: false,
      isStale: true,
      staleReason: 'PR #12 已合并',
      hasHostSidebarActivity: false,
      linkedPrState: 'MERGED'
    }
  ]
}

const BOT_FOCUSED_BOOTSTRAP: BootstrapState = {
  ...POPULATED_BOOTSTRAP,
  activeWorkspaceId: 'folder:bot-chief',
  bots: [
    {
      id: 'bot-1',
      name: 'chief',
      agent: 'codex',
      paused: false,
      folderName: 'bot-chief',
      worktreeId: 'folder:bot-chief'
    }
  ],
  takeovers: [
    {
      worktreeId: 'repo-1::/work/demo-app-task-bot-locked',
      selector: 'id:repo-1::/work/demo-app-task-bot-locked',
      displayName: 'task-bot-locked',
      branch: 'task/bot-locked',
      path: '/work/demo-app-task-bot-locked',
      repoId: 'repo-1',
      projectName: 'demo-app',
      botName: 'chief',
      botWorktreeId: 'folder:bot-chief',
      originParentWorktreeId: 'repo-1::/work/demo-app',
      originParentLabel: 'demo-app / main',
      childWorktreeIds: [],
      kept: false,
      source: 'discovered',
      recordedAt: null,
      isMainWorktree: false,
      isStale: false,
      staleReason: null,
      hasHostSidebarActivity: true,
      linkedPrState: null,
      botOwnerLocked: true
    }
  ]
}

export default defineCheck({
  empty: {
    requests: {
      'work.bootstrap': EMPTY_BOOTSTRAP
    }
  },
  populated: {
    requests: {
      'work.bootstrap': POPULATED_BOOTSTRAP
    }
  },
  botFocused: {
    persisted: {
      plugin: {
        activeTab: 'launcher',
        mode: 'op'
      }
    },
    requests: {
      'work.bootstrap': BOT_FOCUSED_BOOTSTRAP
    }
  },
  takeMultiLine: {
    persisted: {
      plugin: {
        activeTab: 'launcher',
        mode: 'take',
        multiLine: true
      }
    },
    requests: {
      'work.bootstrap': POPULATED_BOOTSTRAP
    }
  },
  activeTakeovers: {
    persisted: {
      plugin: {
        activeTab: 'takeovers'
      }
    },
    requests: {
      'work.bootstrap': ACTIVE_TAKEOVERS_BOOTSTRAP
    }
  },
  skillSync: {
    persisted: {
      plugin: {
        activeTab: 'skill'
      }
    },
    requests: {
      'work.bootstrap': POPULATED_BOOTSTRAP
    }
  },
  errorState: {
    requests: {
      'work.bootstrap': () => {
        throw hostError('action_failed', 'Mock bootstrap failure')
      }
    }
  }
})
