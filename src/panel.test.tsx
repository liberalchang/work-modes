import { afterEach, assert, describe, mockHost, mount, test, type TestPanel } from 'orca/testing'
import * as panelModule from './panel'
import type { BootstrapState, LaunchPayload, LaunchResult } from './types'

let panel: TestPanel | undefined
afterEach(async () => {
  if (panel) {
    await panel.unmount()
    panel = undefined
  }
})

function makeBootstrap(overrides?: Partial<BootstrapState>): BootstrapState {
  return {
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
        name: 'notes-folder',
        kind: 'folder',
        hostId: 'local',
        path: '/work/notes-folder'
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
        selector: 'id:repo-1::/work/demo-app'
      },
      {
        id: 'ws-feat',
        kind: 'worktree',
        name: 'feat-ui',
        project: 'demo-app',
        projectId: 'repo-1',
        path: '/work/demo-app-feat-ui',
        branch: 'feat/ui',
        hostId: 'local',
        isMainWorktree: false,
        selector: 'id:repo-1::/work/demo-app-feat-ui'
      }
    ],
    activeWorkspaceId: 'ws-main',
    activeTerminalId: 'term-42',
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
    takeovers: [
      {
        worktreeId: 'repo-1::/work/demo-app-task-api',
        selector: 'id:repo-1::/work/demo-app-task-api',
        displayName: 'task-api',
        branch: 'task/api',
        path: '/work/demo-app-task-api',
        repoId: 'repo-1',
        projectName: 'demo-app',
        botName: 'chief',
        botWorktreeId: 'folder:bot-1',
        originParentWorktreeId: 'repo-1::/work/demo-app',
        originParentLabel: 'demo-app / main',
        childWorktreeIds: [],
        kept: false,
        source: 'tracked',
        recordedAt: 1700000000000
      }
    ],
    skillSourceHash: 'hash-src',
    skillTargets: [
      {
        id: 'agents',
        label: '~/.agents/skills/work',
        dest: '/tmp/agents/work',
        status: 'missing',
        sourceHash: 'hash-src',
        targetHash: null,
        fileCount: 0
      },
      {
        id: 'claude',
        label: '~/.claude/skills/work',
        dest: '/tmp/claude/work',
        status: 'outdated',
        sourceHash: 'hash-src',
        targetHash: 'old-hash',
        fileCount: 2
      }
    ],
    settings: {
      defaultBot: 'chief',
      defaultMultiAgents: 'claude,codex',
      multiLineStrategy: 'temp-branch',
      autoRemoveCandidateWorktrees: true,
      skillSyncTargets: 'agents,claude'
    },
    warnings: [],
    ...overrides
  }
}

describe('WorkModesPanel', () => {
  test('switches modes, previews /work command, and launches to Bot', async () => {
    const launched: LaunchPayload[] = []
    const host = mockHost({
      requests: {
        'work.bootstrap': () => makeBootstrap(),
        'work.launch': (input): LaunchResult => {
          launched.push(input)
          return {
            ok: true,
            command: '/work take demo-app "Build search" --multi --agents claude,codex',
            dispatchTarget: input.dispatchTarget ?? 'bot',
            targetBot: input.botName,
            message: '已按 take --multi 模式派发给 chief。'
          }
        }
      }
    })

    panel = await mount(panelModule, { host })
    assert.ok(panel.find({ type: 'Heading', text: 'Work Modes' }))

    // Switch to take mode and enable multi-line
    await panel.select({ label: '工作模式' }, 'take')
    await panel.toggle({ label: '启用多线开发 (--multi)' })
    await panel.type({ label: '任务需求' }, 'Build search', { replace: true })

    const codeBlock = panel.find({ type: 'Code' })
    assert.equal(
      codeBlock?.text,
      '/work take demo-app "Build search" --multi --agents claude,codex'
    )

    await panel.press({ role: 'button', text: '启动工作模式' })
    assert.equal(launched.length, 1)
    assert.equal(launched[0].mode, 'take')
    assert.equal(launched[0].multiLine, true)
    assert.deepEqual(launched[0].agents, ['claude', 'codex'])
    assert.equal(launched[0].botName, 'chief')
    assert.ok(panel.find({ text: /已按 take --multi 模式派发给 chief/ }))
    assert.deepEqual(panel.errors, [])
    assert.deepEqual(panel.warnings, [])
    assert.deepEqual(panel.refusals, [])
  })

  test('guards folder projects from take / multi-line launch', async () => {
    const host = mockHost({
      requests: {
        'work.bootstrap': () => makeBootstrap()
      }
    })

    panel = await mount(panelModule, { host })
    await panel.select({ label: '工作模式' }, 'take')
    await panel.select({ label: '目标项目' }, 'folder-1')
    await panel.type({ label: '任务需求' }, 'Try folder takeover', { replace: true })

    assert.ok(panel.find({ type: 'Callout', label: '普通文件夹工作区限制' }))
    const launchBtn = panel.find({ role: 'button', text: '启动工作模式' })
    assert.equal(launchBtn?.disabled, true)
    assert.deepEqual(panel.errors, [])
    assert.deepEqual(panel.refusals, [])
  })

  test('lists takeovers, supports return/open/keep, and reacts to work.stateChanged', async () => {
    const returnedIds: string[] = []
    const openedIds: string[] = []
    const keptIds: string[] = []
    let bootstrapState = makeBootstrap()

    const host = mockHost({
      requests: {
        'work.bootstrap': () => bootstrapState,
        'work.takeover.return': ({ worktreeId }) => {
          returnedIds.push(worktreeId)
          bootstrapState = makeBootstrap({ takeovers: [] })
          return { ok: true, message: '已归还到 demo-app / main。', returnedChildren: 0 }
        },
        'work.workspace.open': ({ workspaceId }) => {
          openedIds.push(workspaceId)
          return { opened: true }
        },
        'work.takeover.keep': ({ worktreeId }) => {
          keptIds.push(worktreeId)
          return { ok: true }
        }
      }
    })

    panel = await mount(panelModule, { host })
    await panel.select({ label: 'Work Modes 视图' }, 'takeovers')

    assert.ok(panel.find({ type: 'Card', label: 'task-api' }))

    await panel.press({ role: 'button', text: '打开' })
    assert.deepEqual(openedIds, ['repo-1::/work/demo-app-task-api'])

    await panel.press({ role: 'button', text: '保留在 Bot 下' })
    assert.deepEqual(keptIds, ['repo-1::/work/demo-app-task-api'])

    await panel.press({ role: 'button', text: '归还到项目' })
    assert.deepEqual(returnedIds, ['repo-1::/work/demo-app-task-api'])
    assert.ok(panel.find({ type: 'EmptyState', label: '暂无进行中的移交工作区' }))

    // Push a newly discovered takeover from the worker
    await panel.post('work.stateChanged', {
      takeovers: makeBootstrap().takeovers,
      skillTargets: [],
      activeWorkspaceId: 'ws-main'
    })
    assert.ok(panel.find({ type: 'Card', label: 'task-api' }))
    assert.deepEqual(panel.errors, [])
    assert.deepEqual(panel.warnings, [])
    assert.deepEqual(panel.refusals, [])
  })

  test('syncs bundled /work skill from the Skill tab', async () => {
    const syncedTargets: string[][] = []
    const host = mockHost({
      requests: {
        'work.bootstrap': () => makeBootstrap(),
        'work.skill.sync': ({ targets }) => {
          syncedTargets.push(targets)
          return {
            synced: [
              {
                id: 'agents',
                label: '~/.agents/skills/work',
                dest: '/tmp/agents/work',
                status: 'installed',
                sourceHash: 'hash-src',
                targetHash: 'hash-src',
                fileCount: 3
              },
              {
                id: 'claude',
                label: '~/.claude/skills/work',
                dest: '/tmp/claude/work',
                status: 'installed',
                sourceHash: 'hash-src',
                targetHash: 'hash-src',
                fileCount: 3
              }
            ]
          }
        }
      }
    })

    panel = await mount(panelModule, { host })
    await panel.select({ label: 'Work Modes 视图' }, 'skill')
    await panel.press({ role: 'button', text: '同步 /work 技能' })

    assert.deepEqual(syncedTargets, [['agents', 'claude']])
    assert.ok(panel.find({ text: /已同步 \/work 技能到 2 个目标/ }))
    assert.deepEqual(panel.errors, [])
    assert.deepEqual(panel.warnings, [])
    assert.deepEqual(panel.refusals, [])
  })
})
