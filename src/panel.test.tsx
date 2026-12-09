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
        recordedAt: 1700000000000,
        isMainWorktree: false,
        isStale: false,
        staleReason: null,
        hasHostSidebarActivity: true,
        linkedPrState: 'OPEN'
      }
    ],
    skillSourceHash: 'hash-src',
    skillTargets: [
      {
        id: 'agents',
        label: '~/.agents/skills (work* 5 技能)',
        dest: '/tmp/agents/skills',
        status: 'missing',
        sourceHash: 'hash-src',
        targetHash: null,
        fileCount: 0
      },
      {
        id: 'claude',
        label: '~/.claude/skills (work* 5 技能)',
        dest: '/tmp/claude/skills',
        status: 'outdated',
        sourceHash: 'hash-src',
        targetHash: 'old-hash',
        fileCount: 3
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

  test('syncs bundled /work skill with scoped global, all (including bots), and per-row actions', async () => {
    const syncCalls: Array<{ targets?: string[] }> = []
    const initialTargets = [
      {
        id: 'agents',
        label: '~/.agents/skills (work* 5 技能)',
        dest: '/tmp/agents/skills',
        status: 'installed' as const,
        sourceHash: 'hash-src',
        targetHash: 'hash-src',
        fileCount: 7
      },
      {
        id: 'claude',
        label: '~/.claude/skills (work* 5 技能)',
        dest: '/tmp/claude/skills',
        status: 'outdated' as const,
        sourceHash: 'hash-src',
        targetHash: 'old-hash',
        fileCount: 3
      },
      {
        id: 'bot:bot-chief',
        label: '~/.orca/bots/bot-chief/skills (work* 5 技能)',
        dest: '/tmp/bots/bot-chief/skills',
        status: 'missing' as const,
        sourceHash: 'hash-src',
        targetHash: null,
        fileCount: 0
      }
    ]
    let currentTargets = initialTargets.map((item) => ({ ...item }))

    const host = mockHost({
      requests: {
        'work.bootstrap': () => makeBootstrap({ skillTargets: currentTargets }),
        'work.skill.sync': (input) => {
          syncCalls.push(input)
          const requested = input.targets && input.targets.length > 0 ? input.targets : ['agents', 'claude']
          const syncedIds = new Set<string>()
          for (const spec of requested) {
            if (spec === 'all-global') {
              syncedIds.add('agents')
              syncedIds.add('claude')
            } else if (spec === 'all-bots') {
              syncedIds.add('bot:bot-chief')
            } else {
              syncedIds.add(spec)
            }
          }
          currentTargets = currentTargets.map((item) =>
            syncedIds.has(item.id)
              ? { ...item, status: 'installed' as const, targetHash: 'hash-src', fileCount: 7 }
              : item
          )
          return {
            synced: currentTargets.filter((item) => syncedIds.has(item.id)),
            targets: currentTargets
          }
        }
      }
    })

    panel = await mount(panelModule, { host })
    await panel.select({ label: 'Work Modes 视图' }, 'skill')

    // 1. Primary button syncs global targets only (empty payload -> worker uses skillSyncTargets)
    await panel.press({ role: 'button', text: '同步全局目标' })
    assert.deepEqual(syncCalls[0], {})
    assert.ok(panel.find({ text: /已同步 5 个 \/work\* 技能到 2 个目标根目录/ }))
    // Bot row is still preserved and has its per-row 同步 button (now the only non-installed row)
    assert.ok(panel.find({ text: '~/.orca/bots/bot-chief/skills (work* 5 技能)' }))
    assert.ok(panel.find({ role: 'button', text: '同步' }))

    // Verify 5-command cheatsheet renders all 5 slash commands
    const cheatsheetCode = panel.find({ type: 'Code' })
    assert.ok(cheatsheetCode)
    assert.match(cheatsheetCode.text ?? '', /\/work quick/)
    assert.match(cheatsheetCode.text ?? '', /\/work-op/)
    assert.match(cheatsheetCode.text ?? '', /\/work-take/)
    assert.match(cheatsheetCode.text ?? '', /\/work-multi/)
    assert.match(cheatsheetCode.text ?? '', /\/work-return/)

    // 2. Per-row button syncs that specific Bot target
    await panel.press({ role: 'button', text: '同步' })
    assert.deepEqual(syncCalls[1], { targets: ['bot:bot-chief'] })
    assert.equal(panel.find({ role: 'button', text: '同步' }), null)

    // 3. Secondary button syncs all global + all bots explicitly
    await panel.press({ role: 'button', text: '同步全部（含 Bot）' })
    assert.deepEqual(syncCalls[2], { targets: ['all-global', 'all-bots'] })
    assert.ok(panel.find({ text: /已同步 5 个 \/work\* 技能到 3 个目标根目录/ }))

    assert.deepEqual(panel.errors, [])
    assert.deepEqual(panel.warnings, [])
    assert.deepEqual(panel.refusals, [])
  })

  test('renders first-run init banner for missing/outdated global skills, syncs and hides it, supports dismiss and work.selectTab', async () => {
    const syncCalls: Array<{ targets?: string[] }> = []
    const host = mockHost({
      requests: {
        'work.bootstrap': () => makeBootstrap(),
        'work.skill.sync': (input) => {
          syncCalls.push(input)
          const installed = makeBootstrap().skillTargets.map((t) => ({
            ...t,
            status: 'installed' as const,
            targetHash: 'hash-src',
            fileCount: 3
          }))
          return { synced: installed, targets: installed }
        }
      }
    })

    // 1. Missing global skill -> shows first-run init banner mentioning all 5 commands
    panel = await mount(panelModule, { host })
    assert.ok(panel.find({ type: 'Callout', label: '首次使用初始化：同步内置 /work* 技能套件' }))
    assert.ok(panel.find({ text: /\/work、\/work-op、\/work-take、\/work-multi、\/work-return/ }))

    // 2. Clicking 一键初始化（同步全局 5 技能） invokes work.skill.sync {} and hides banner
    await panel.press({ role: 'button', text: '一键初始化（同步全局 5 技能）' })
    assert.deepEqual(syncCalls, [{}])
    assert.equal(panel.find({ type: 'Callout', label: '首次使用初始化：同步内置 /work* 技能套件' }), null)
    assert.equal(panel.find({ type: 'Callout', label: '检测到内置 /work* 技能套件有更新' }), null)

    // 3. work.selectTab panel event switches active tab to 'skill'
    await panel.post('work.selectTab', { tab: 'skill' })
    assert.ok(panel.find({ type: 'Card', label: '内置 /work* 技能套件同步（5 技能）' }))
    assert.ok(panel.find({ type: 'Card', label: '/work* 快捷命令速查' }))

    assert.deepEqual(panel.errors, [])
    assert.deepEqual(panel.warnings, [])
    assert.deepEqual(panel.refusals, [])

    await panel.unmount()
    panel = undefined

    // 4. Outdated-only global skill -> shows update banner, clicking 稍后 dismisses it
    const outdatedHost = mockHost({
      requests: {
        'work.bootstrap': () =>
          makeBootstrap({
            skillTargets: [
              {
                id: 'agents',
                label: '~/.agents/skills (work* 5 技能)',
                dest: '/tmp/agents/skills',
                status: 'installed',
                sourceHash: 'hash-src',
                targetHash: 'hash-src',
                fileCount: 7
              },
              {
                id: 'claude',
                label: '~/.claude/skills (work* 5 技能)',
                dest: '/tmp/claude/skills',
                status: 'outdated',
                sourceHash: 'hash-src',
                targetHash: 'old-hash',
                fileCount: 3
              }
            ]
          })
      }
    })
    panel = await mount(panelModule, { host: outdatedHost })
    assert.ok(panel.find({ type: 'Callout', label: '检测到内置 /work* 技能套件有更新' }))
    await panel.press({ role: 'button', text: '稍后' })
    assert.equal(panel.find({ type: 'Callout', label: '检测到内置 /work* 技能套件有更新' }), null)

    assert.deepEqual(panel.errors, [])
    assert.deepEqual(panel.warnings, [])
    assert.deepEqual(panel.refusals, [])
  })

  test('toggles installed agent chips in --multi and supports master takeover option', async () => {
    const launched: LaunchPayload[] = []
    const host = mockHost({
      requests: {
        'work.bootstrap': () =>
          makeBootstrap({
            agents: [
              { id: 'claude', name: 'Claude', isDefault: false },
              { id: 'codex', name: 'Codex', isDefault: true },
              { id: 'antigravity', name: 'Antigravity', isDefault: false }
            ]
          }),
        'work.launch': (input): LaunchResult => {
          launched.push(input)
          return {
            ok: true,
            command: '/work take demo-app "Migrate monorepo" --multi --agents claude,antigravity --master',
            dispatchTarget: input.dispatchTarget ?? 'bot',
            targetBot: input.botName,
            message: '已按 take --multi 模式派发给 chief。'
          }
        }
      }
    })

    panel = await mount(panelModule, { host })
    await panel.select({ label: '工作模式' }, 'take')
    await panel.toggle({ label: '启用多线开发 (--multi)' })

    // Click 'antigravity' chip to add it, then click 'codex' chip to toggle it off
    await panel.press({ role: 'button', text: 'antigravity' })
    await panel.press({ role: 'button', text: 'codex' })

    // Choose 'master' takeover target and verify warning callout + --master preview
    await panel.select({ label: '移交目标' }, 'master')
    assert.ok(panel.find({ type: 'Callout', label: '整棵项目主工作区移交说明' }))

    await panel.type({ label: '任务需求' }, 'Migrate monorepo', { replace: true })
    const codeBlock = panel.find({ type: 'Code' })
    assert.equal(
      codeBlock?.text,
      '/work take demo-app "Migrate monorepo" --multi --agents claude,antigravity --master'
    )

    await panel.press({ role: 'button', text: '启动工作模式' })
    assert.equal(launched.length, 1)
    assert.equal(launched[0].takeoverTarget, 'master')
    assert.equal(launched[0].existingWorktreeId, null)
    assert.equal(launched[0].existingWorktreeLabel, null)
    assert.deepEqual(launched[0].agents, ['claude', 'antigravity'])
    assert.deepEqual(panel.errors, [])
    assert.deepEqual(panel.warnings, [])
    assert.deepEqual(panel.refusals, [])
  })

  test('separates active vs collapsible stale takeovers, counts active only in header badge, and supports batch return', async () => {
    const batchCalls: string[][] = []
    let bootstrapState = makeBootstrap({
      takeovers: [
        {
          worktreeId: 'repo-1::/work/demo-app',
          selector: 'id:repo-1::/work/demo-app',
          displayName: 'main',
          branch: 'main',
          path: '/work/demo-app',
          repoId: 'repo-1',
          projectName: 'demo-app',
          botName: 'chief',
          botWorktreeId: 'folder:bot-1',
          originParentWorktreeId: null,
          originParentLabel: 'Project top-level (--no-parent)',
          childWorktreeIds: [],
          kept: false,
          source: 'tracked',
          recordedAt: 1700000000000,
          isMainWorktree: true,
          isStale: false,
          staleReason: null,
          hasHostSidebarActivity: true,
          linkedPrState: null
        },
        {
          worktreeId: 'repo-1::/work/demo-app-old-pr',
          selector: 'id:repo-1::/work/demo-app-old-pr',
          displayName: 'old-pr-branch',
          branch: 'feat/old-pr',
          path: '/work/demo-app-old-pr',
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
        },
        {
          worktreeId: 'repo-1::/work/demo-app-dormant',
          selector: 'id:repo-1::/work/demo-app-dormant',
          displayName: 'dormant-branch',
          branch: 'feat/dormant',
          path: '/work/demo-app-dormant',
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
          staleReason: '侧栏已休眠 / 非活跃',
          hasHostSidebarActivity: false,
          linkedPrState: null
        }
      ]
    })

    const host = mockHost({
      requests: {
        'work.bootstrap': () => bootstrapState,
        'work.takeover.returnBatch': ({ worktreeIds }) => {
          batchCalls.push(worktreeIds)
          bootstrapState = makeBootstrap({
            takeovers: bootstrapState.takeovers.filter((t) => !worktreeIds.includes(t.worktreeId))
          })
          return {
            ok: true,
            returned: worktreeIds.length,
            failed: 0,
            message: `已批量归还 ${worktreeIds.length} 个工作区到原项目。`
          }
        }
      }
    })

    panel = await mount(panelModule, { host })

    // Header badge counts ONLY active takeovers (1), not total (3)
    assert.ok(panel.find({ type: 'Badge', text: '1 移交中' }))

    await panel.select({ label: 'Work Modes 视图' }, 'takeovers')
    assert.ok(panel.find({ type: 'Card', label: 'main' }))
    assert.ok(panel.find({ type: 'Badge', text: '主工作区' }))
    assert.ok(panel.find({ type: 'Collapsible', label: '历史 / 休眠工作树 (2 个)' }))
    // Closed by default
    assert.equal(panel.find({ role: 'button', text: '一键全部归还到项目' }), null)

    // Expand collapsible and trigger batch return on stale takeovers
    await panel.toggle({ type: 'Collapsible', label: '历史 / 休眠工作树 (2 个)' })
    assert.ok(panel.find({ text: /PR #12 已合并/ }))
    await panel.press({ role: 'button', text: '一键全部归还到项目' })
    assert.deepEqual(batchCalls, [
      ['repo-1::/work/demo-app-old-pr', 'repo-1::/work/demo-app-dormant']
    ])
    assert.equal(panel.find({ type: 'Collapsible' }), null)

    // Stale-only state shows informational callout and 0 移交 header badge
    await panel.post('work.stateChanged', {
      takeovers: [
        {
          worktreeId: 'repo-1::/work/demo-app-dormant',
          selector: 'id:repo-1::/work/demo-app-dormant',
          displayName: 'dormant-branch',
          branch: 'feat/dormant',
          path: '/work/demo-app-dormant',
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
          staleReason: '侧栏已休眠 / 非活跃',
          hasHostSidebarActivity: false,
          linkedPrState: null
        }
      ],
      skillTargets: [],
      activeWorkspaceId: 'ws-main'
    })
    assert.ok(panel.find({ type: 'Badge', text: '0 移交' }))
    assert.ok(panel.find({ type: 'Callout', label: '当前无活跃移交工作区' }))
    assert.deepEqual(panel.errors, [])
    assert.deepEqual(panel.warnings, [])
    assert.deepEqual(panel.refusals, [])
  })
})
