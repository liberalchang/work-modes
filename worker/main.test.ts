import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, assert, describe, mockHost, mountWorker, test } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import { createWorker } from './main'
import {
  discoverTakeoversFromWorktrees,
  enrichBotsWithHomes,
  parseBotList,
  parseCreatedWorktree,
  parseInstalledAgents,
  parseWorktreePs,
  resolveOrcaCliCommand,
  type CliRunner
} from './orca-cli'
import {
  BUNDLED_SKILL_NAMES,
  computeBundleHash,
  createSkillSyncService,
  resolveDefaultSkillSourceDir
} from './skill-sync'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
})

const SAMPLE_BOT_LIST_JSON = JSON.stringify({
  ok: true,
  result: {
    bots: [
      {
        id: 'bot-uuid-1',
        name: 'chief',
        agent: 'codex',
        paused: false,
        specialty: 'Coordinates projects'
      },
      {
        id: 'bot-uuid-2',
        name: 'researcher',
        agent: 'antigravity',
        paused: true,
        specialty: 'Web research'
      }
    ]
  }
})

const SAMPLE_AGENTS_JSON = JSON.stringify({
  ok: true,
  result: {
    agents: [
      { id: 'claude', name: 'Claude', default: false },
      { id: 'codex', name: 'Codex', default: true }
    ]
  }
})

function makeSampleWorktreePsJson(options?: {
  taskParent?: string | null
  childParent?: string | null
}): string {
  const taskParent = options?.taskParent === undefined ? 'folder:bot-home-1' : options.taskParent
  const childParent = options?.childParent === undefined ? 'folder:bot-home-1' : options.childParent

  return JSON.stringify({
    ok: true,
    result: {
      worktrees: [
        {
          workspaceKind: 'folder-workspace',
          worktreeId: 'folder:bot-home-1',
          repoId: 'folder-workspace:bots',
          repo: 'Bots',
          path: '/home/user/.orca/bots/chief-home',
          branch: '',
          isMainWorktree: false,
          bot: 'chief',
          botHome: true,
          parentWorktreeId: null,
          childWorktreeIds: taskParent === 'folder:bot-home-1' ? ['repo-1::/work/demo-task-1'] : [],
          displayName: 'chief',
          address: { worktree: 'folder:bot-home-1' }
        },
        {
          workspaceKind: 'git',
          worktreeId: 'repo-1::/work/demo',
          repoId: 'repo-1',
          repo: 'demo',
          path: '/work/demo',
          branch: 'refs/heads/main',
          isMainWorktree: true,
          parentWorktreeId: null,
          childWorktreeIds: [],
          displayName: 'main',
          address: { worktree: 'id:repo-1::/work/demo' }
        },
        {
          workspaceKind: 'git',
          worktreeId: 'repo-1::/work/demo-task-1',
          repoId: 'repo-1',
          repo: 'demo',
          path: '/work/demo-task-1',
          branch: 'refs/heads/task/rate-limit',
          isMainWorktree: false,
          parentWorktreeId: taskParent,
          childWorktreeIds: ['repo-1::/work/demo-ml-claude-1'],
          displayName: 'rate-limit',
          hasHostSidebarActivity: true,
          status: 'active',
          sidebarStatus: 'active',
          parent: taskParent ? { selector: taskParent } : null,
          address: { worktree: 'id:repo-1::/work/demo-task-1' }
        },
        {
          workspaceKind: 'git',
          worktreeId: 'repo-1::/work/demo-ml-claude-1',
          repoId: 'repo-1',
          repo: 'demo',
          path: '/work/demo-ml-claude-1',
          branch: 'refs/heads/ml/rate-limit/claude-1',
          isMainWorktree: false,
          parentWorktreeId: childParent,
          childWorktreeIds: [],
          displayName: 'rate-limit · claude-1',
          hasHostSidebarActivity: true,
          status: 'active',
          sidebarStatus: 'active',
          parent: childParent ? { selector: childParent } : null,
          address: { worktree: 'id:repo-1::/work/demo-ml-claude-1' }
        }
      ]
    }
  })
}

describe('orca-cli parsers', () => {
  test('parses bot list, installed agents, worktree ps, and discovers Bot-parented takeovers', () => {
    const bots = parseBotList(SAMPLE_BOT_LIST_JSON)
    assert.equal(bots.length, 2)
    assert.equal(bots[0].name, 'chief')
    assert.equal(bots[1].paused, true)

    const agents = parseInstalledAgents(SAMPLE_AGENTS_JSON)
    assert.deepEqual(
      agents.map((a) => `${a.id}:${a.isDefault}`),
      ['claude:false', 'codex:true']
    )

    const worktrees = parseWorktreePs(makeSampleWorktreePsJson({ childParent: 'repo-1::/work/demo-task-1' }))
    assert.equal(worktrees.length, 4)
    assert.equal(worktrees[1].branch, 'main')

    const enrichedBots = enrichBotsWithHomes(bots, worktrees)
    assert.equal(enrichedBots[0].folderName, 'chief-home')
    assert.equal(enrichedBots[0].worktreeId, 'folder:bot-home-1')

    const takeovers = discoverTakeoversFromWorktrees(worktrees, {})
    assert.equal(takeovers.length, 1)
    assert.equal(takeovers[0].worktreeId, 'repo-1::/work/demo-task-1')
    assert.equal(takeovers[0].botName, 'chief')
    assert.equal(takeovers[0].originParentWorktreeId, 'repo-1::/work/demo')
    assert.equal(takeovers[0].source, 'discovered')
    assert.deepEqual(takeovers[0].childWorktreeIds, ['repo-1::/work/demo-ml-claude-1'])
  })

  test('resolveOrcaCliCommand respects ORCA_CLI_COMMAND, Windows .exe/.cmd priority, and Linux orca-ide', () => {
    // 1. Explicit ORCA_CLI_COMMAND wins over everything
    assert.equal(
      resolveOrcaCliCommand({
        env: {
          ORCA_CLI_COMMAND: '  /custom/orca-bin  ',
          PATH: 'C:\\tools',
          LOCALAPPDATA: 'C:\\Users\\test\\AppData\\Local'
        },
        platform: 'win32',
        existsSync: () => true
      }),
      '/custom/orca-bin'
    )

    // 2. Windows prefers orca.exe on PATH over orca.cmd and LOCALAPPDATA
    const winPathExe = 'C:\\bin\\orca.exe'
    const winPathCmd = 'C:\\cmd-first\\orca.cmd'
    const winStdExe = 'C:\\Users\\test\\AppData\\Local\\Programs\\orca\\resources\\bin\\orca.exe'
    assert.equal(
      resolveOrcaCliCommand({
        env: {
          Path: 'C:\\cmd-first;C:\\bin',
          LOCALAPPDATA: 'C:\\Users\\test\\AppData\\Local'
        },
        platform: 'win32',
        existsSync: (p) => p === winPathCmd || p === winPathExe || p === winStdExe
      }),
      winPathExe
    )

    // 3. Windows falls back to %LOCALAPPDATA%\Programs\orca\resources\bin\orca.exe before orca.cmd
    assert.equal(
      resolveOrcaCliCommand({
        env: {
          PATH: 'C:\\cmd-first',
          LOCALAPPDATA: 'C:\\Users\\test\\AppData\\Local'
        },
        platform: 'win32',
        existsSync: (p) => p === winPathCmd || p === winStdExe
      }),
      winStdExe
    )

    // 4. Windows falls back to orca.cmd on PATH when no orca.exe exists
    assert.equal(
      resolveOrcaCliCommand({
        env: {
          PATH: 'C:\\cmd-first',
          LOCALAPPDATA: 'C:\\Users\\test\\AppData\\Local'
        },
        platform: 'win32',
        existsSync: (p) => p === winPathCmd
      }),
      winPathCmd
    )

    // 5. Windows falls back to bare 'orca' when nothing matches
    assert.equal(
      resolveOrcaCliCommand({
        env: { PATH: 'C:\\empty' },
        platform: 'win32',
        existsSync: () => false
      }),
      'orca'
    )

    // 6. Linux prefers orca-ide on PATH over bare 'orca'
    assert.equal(
      resolveOrcaCliCommand({
        env: { PATH: '/usr/local/bin:/usr/bin' },
        platform: 'linux',
        existsSync: (p) => p === '/usr/local/bin/orca-ide' || p === '/usr/bin/orca'
      }),
      '/usr/local/bin/orca-ide'
    )

    // 7. Linux falls back to bare 'orca' when orca-ide is not on PATH
    assert.equal(
      resolveOrcaCliCommand({
        env: { PATH: '/usr/local/bin:/usr/bin' },
        platform: 'linux',
        existsSync: (p) => p === '/usr/bin/orca'
      }),
      'orca'
    )

    // 8. macOS returns 'orca'
    assert.equal(
      resolveOrcaCliCommand({
        env: { PATH: '/usr/local/bin' },
        platform: 'darwin',
        existsSync: () => true
      }),
      'orca'
    )
  })
})

describe('worker handlers, commands, events, and skill sync', () => {
  test('bootstraps, dispatches handoff via temp file, injects into terminal, and guards folder projects', async () => {
    const fakeHome = makeTempDir('wm-home-')
    const cliCalls: { args: readonly string[]; bodyFileContent?: string }[] = []

    const cliRunner: CliRunner = async (args) => {
      let bodyFileContent: string | undefined
      const bodyIdx = args.indexOf('--body-file')
      if (bodyIdx >= 0 && args[bodyIdx + 1]) {
        bodyFileContent = fs.readFileSync(args[bodyIdx + 1], 'utf8')
      }
      cliCalls.push({ args, bodyFileContent })

      if (args[0] === 'bot' && args[1] === 'list') {
        return { stdout: SAMPLE_BOT_LIST_JSON, stderr: '', exitCode: 0 }
      }
      if (args[0] === 'agent' && args[1] === 'installed') {
        return { stdout: SAMPLE_AGENTS_JSON, stderr: '', exitCode: 0 }
      }
      if (args[0] === 'worktree' && args[1] === 'ps') {
        return {
          stdout: makeSampleWorktreePsJson({ childParent: 'repo-1::/work/demo-task-1' }),
          stderr: '',
          exitCode: 0
        }
      }
      if (args[0] === 'worktree' && args[1] === 'create') {
        const branchIdx = args.indexOf('--branch')
        const nameIdx = args.indexOf('--name')
        const branch = branchIdx >= 0 ? args[branchIdx + 1] : 'task/created'
        const name = nameIdx >= 0 ? args[nameIdx + 1] : 'created'
        const slugPath = branch.replace(/[^a-zA-Z0-9_-]+/g, '-')
        return {
          stdout: JSON.stringify({
            ok: true,
            result: {
              worktree: {
                id: `repo-1::/work/${slugPath}`,
                path: `/work/${slugPath}`,
                branch: `refs/heads/${branch}`,
                displayName: name
              }
            }
          }),
          stderr: '',
          exitCode: 0
        }
      }
      if (args[0] === 'orchestration' && args[1] === 'send') {
        return { stdout: '{"ok":true}', stderr: '', exitCode: 0 }
      }
      return { stdout: '{"ok":true}', stderr: '', exitCode: 0 }
    }

    const host = mockHost({
      settings: {
        defaultBot: 'chief',
        defaultMultiAgents: 'claude,codex',
        multiLineStrategy: 'temp-branch',
        autoRemoveCandidateWorktrees: true,
        skillSyncTargets: 'agents,claude'
      },
      results: {
        'project.list': {
          projects: [
            { id: 'repo-1', name: 'demo', kind: 'git', hostId: 'local', path: '/work/demo' },
            { id: 'folder-1', name: 'docs', kind: 'folder', hostId: 'local', path: '/work/docs' }
          ],
          truncated: false
        },
        'workspace.list': {
          workspaces: [
            {
              id: 'ws-main',
              kind: 'worktree',
              name: 'main',
              project: 'demo',
              projectId: 'repo-1',
              path: '/work/demo',
              branch: 'main',
              hostId: 'local'
            }
          ],
          truncated: false
        },
        'workspace.readContext': {
          workspaceId: 'ws-main',
          branch: 'main',
          displayName: 'main',
          terminals: [{ id: 'term-99', title: 'Shell' }]
        },
        'terminal.sendText': { accepted: true },
        'notifications.show': { delivered: true },
        'statusBar.update': { ok: true },
        'workspace.open': { opened: true },
        'commands.run': { ran: true }
      }
    })

    const skillSync = createSkillSyncService({ homeDir: fakeHome, includeDiskBots: false })
    const testMain = {
      default: async (orca: OrcaWorkerApi) => {
        const controller = createWorker(orca, { cliRunner, skillSync })
        await controller.refreshState({ queryCli: false, broadcast: false })
      }
    }

    const worker = await mountWorker(testMain, { host })

    // 1. Bootstrap
    const bootstrap = await worker.request('work.bootstrap', {})
    assert.equal(bootstrap.projects.length, 2)
    assert.equal(bootstrap.bots.length, 2)
    assert.equal(bootstrap.agents.length, 2)
    assert.equal(bootstrap.takeovers.length, 1)
    assert.equal(bootstrap.activeTerminalId, 'term-99')
    assert.equal(bootstrap.skillTargets.length, 3) // agents, claude, bot:chief-home

    // 2. Folder project guard refuses take / multi-line
    const folderBlocked = await worker.request('work.launch', {
      mode: 'take',
      projectId: 'folder-1',
      projectName: 'docs',
      requirement: 'Should fail on folder',
      botName: 'chief',
      dispatchTarget: 'bot'
    })
    assert.equal(folderBlocked.ok, false)
    assert.match(folderBlocked.message, /Folder/)

    // 3. Dispatch op --multi handoff: pre-creates project-owned task & candidate worktrees BEFORE sending handoff
    const launchRes = await worker.request('work.launch', {
      mode: 'op',
      projectId: 'repo-1',
      projectName: 'demo',
      requirement: 'Add metrics endpoint',
      multiLine: true,
      agents: ['claude', 'codex'],
      botName: 'chief',
      dispatchTarget: 'bot'
    })
    assert.equal(launchRes.ok, true)
    assert.equal(launchRes.taskWorktreeId, 'repo-1::/work/task-add-metrics-endpoint')
    assert.equal(launchRes.taskWorktreeSelector, 'id:repo-1::/work/task-add-metrics-endpoint')
    assert.equal(launchRes.preparedCandidates?.length, 2)

    const createCalls = cliCalls.filter((c) => c.args[0] === 'worktree' && c.args[1] === 'create')
    assert.equal(createCalls.length, 3)
    // First create: task/<slug> parented to project master
    assert.ok(createCalls[0].args.includes('task/add-metrics-endpoint'))
    assert.ok(createCalls[0].args.includes('id:repo-1::/work/demo'))
    // Next creates: ml/<slug>/* candidates parented to task/<slug>
    assert.ok(createCalls[1].args.includes('ml/add-metrics-endpoint/claude-1'))
    assert.ok(createCalls[1].args.includes('id:repo-1::/work/task-add-metrics-endpoint'))
    assert.ok(createCalls[2].args.includes('ml/add-metrics-endpoint/codex-2'))
    assert.ok(createCalls[2].args.includes('id:repo-1::/work/task-add-metrics-endpoint'))

    const sendCall = cliCalls.find((c) => c.args[0] === 'orchestration' && c.args[1] === 'send')
    assert.ok(sendCall)
    assert.ok(sendCall.args.includes('bot:chief'))
    assert.match(sendCall.bodyFileContent ?? '', /\[Work Modes Dispatch\]/)
    assert.match(sendCall.bodyFileContent ?? '', /Add metrics endpoint/)
    assert.match(sendCall.bodyFileContent ?? '', /Pre-created task worktree: id:repo-1::\/work\/task-add-metrics-endpoint/)
    assert.match(sendCall.bodyFileContent ?? '', /Pre-created candidate worktrees/)
    assert.match(sendCall.bodyFileContent ?? '', /NEVER call `orca worktree create`/)
    // Temp file must be deleted after CLI call
    const tmpPath = sendCall.args[sendCall.args.indexOf('--body-file') + 1]
    assert.equal(fs.existsSync(tmpPath), false)

    // 4. Inject command into active terminal (quick & op --local)
    const termRes = await worker.request('work.launch', {
      mode: 'quick',
      requirement: 'Draft weekly summary',
      dispatchTarget: 'active-terminal'
    })
    assert.equal(termRes.ok, true)
    assert.equal(termRes.terminalId, 'term-99')
    assert.equal(host.callsOf('terminal.sendText').length, 1)

    const createsBeforeLocal = cliCalls.filter((c) => c.args[0] === 'worktree' && c.args[1] === 'create').length
    const opLocalRes = await worker.request('work.launch', {
      mode: 'op',
      projectId: 'repo-1',
      projectName: 'demo',
      requirement: 'Local op multi task',
      multiLine: true,
      agents: ['claude', 'codex'],
      dispatchTarget: 'active-terminal'
    })
    assert.equal(opLocalRes.ok, true)
    assert.equal(opLocalRes.terminalId, 'term-99')
    assert.match(opLocalRes.command, /--local$/)
    assert.match(opLocalRes.message, /本地协调命令（--local）/)
    assert.equal(
      cliCalls.filter((c) => c.args[0] === 'worktree' && c.args[1] === 'create').length,
      createsBeforeLocal
    )
    const terminalCalls = host.callsOf('terminal.sendText') as Array<{ text: string }>
    assert.equal(terminalCalls.length, 2)
    assert.match(terminalCalls[1].text, /--local$/)

    // 5. Open workspace maps path to workspace.list id
    const openRes = await worker.request('work.workspace.open', {
      workspaceId: 'repo-1::/work/demo'
    })
    assert.equal(openRes.opened, true)
    assert.deepEqual(host.callsOf('workspace.open'), [{ workspaceId: 'ws-main' }])

    // 6. Toggle sidebar command
    const toggleMsg = await worker.command('work-modes.toggle-sidebar')
    assert.match(String(toggleMsg), /sidebar/i)
    assert.deepEqual(host.callsOf('commands.run'), [{ action: 'sidebar.right.toggle' }])

    // 7. work.ui.selectTab RPC posts work.selectTab panel event
    const postsBeforeSelect = worker.posts.length
    const selectRes = await worker.request('work.ui.selectTab', { tab: 'skill' })
    assert.deepEqual(selectRes, { ok: true, tab: 'skill' })
    assert.equal(worker.posts.length, postsBeforeSelect + 1)
    assert.equal(worker.posts[worker.posts.length - 1].event, 'work.selectTab')
    assert.deepEqual(worker.posts[worker.posts.length - 1].payload, { tab: 'skill' })

    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  })

  test('returns takeover with child cascade, supports keep, handles events, and syncs /work skill to temp dirs', async () => {
    const fakeHome = makeTempDir('wm-sync-home-')
    let returned = false
    const setCalls: string[][] = []

    const cliRunner: CliRunner = async (args) => {
      if (args[0] === 'bot' && args[1] === 'list') {
        return { stdout: SAMPLE_BOT_LIST_JSON, stderr: '', exitCode: 0 }
      }
      if (args[0] === 'agent' && args[1] === 'installed') {
        return { stdout: SAMPLE_AGENTS_JSON, stderr: '', exitCode: 0 }
      }
      if (args[0] === 'worktree' && args[1] === 'ps') {
        return {
          stdout: returned
            ? makeSampleWorktreePsJson({
                taskParent: 'repo-1::/work/demo',
                childParent: 'repo-1::/work/demo-task-1'
              })
            : makeSampleWorktreePsJson({
                taskParent: 'folder:bot-home-1',
                childParent: 'folder:bot-home-1'
              }),
          stderr: '',
          exitCode: 0
        }
      }
      if (args[0] === 'worktree' && args[1] === 'set') {
        setCalls.push([...args])
        returned = true
        return { stdout: '{"ok":true}', stderr: '', exitCode: 0 }
      }
      return { stdout: '{"ok":true}', stderr: '', exitCode: 0 }
    }

    const host = mockHost({
      settings: {
        defaultBot: 'chief',
        defaultMultiAgents: 'claude,codex',
        multiLineStrategy: 'temp-branch',
        autoRemoveCandidateWorktrees: true,
        skillSyncTargets: 'agents,claude'
      },
      results: {
        'statusBar.update': { ok: true }
      }
    })

    const skillSync = createSkillSyncService({ homeDir: fakeHome, includeDiskBots: false })
    const testMain = {
      default: async (orca: OrcaWorkerApi) => {
        const controller = createWorker(orca, { cliRunner, skillSync })
        await controller.refreshState({ queryCli: false, broadcast: false })
      }
    }

    const worker = await mountWorker(testMain, { host })

    // 1. Mark keep first
    const keepRes = await worker.request('work.takeover.keep', {
      worktreeId: 'repo-1::/work/demo-task-1'
    })
    assert.equal(keepRes.ok, true)
    assert.ok(host.data().storage.takeovers)

    // 2. List takeovers command reports active takeover
    const listText = await worker.command('work-modes.list-takeovers')
    assert.match(String(listText), /rate-limit/)
    assert.match(String(listText), /\[kept\]/)

    // 3. Return takeover cascades orphan ml/* candidate worktree under Bot
    const returnRes = await worker.request('work.takeover.return', {
      worktreeId: 'repo-1::/work/demo-task-1'
    })
    assert.equal(returnRes.ok, true)
    assert.equal(returnRes.returnedChildren, 1)
    assert.equal(setCalls.length, 2)
    assert.ok(setCalls[0].includes('id:repo-1::/work/demo-task-1'))
    assert.ok(setCalls[1].includes('id:repo-1::/work/demo-ml-claude-1'))
    assert.ok(setCalls[1].includes('id:repo-1::/work/demo-task-1'))

    // 4. Skill status -> sync -> outdated detection -> stale file pruning (sibling untouched)
    const siblingDir = path.join(fakeHome, '.agents', 'skills', 'other-skill')
    fs.mkdirSync(siblingDir, { recursive: true })
    fs.writeFileSync(path.join(siblingDir, 'SKILL.md'), 'keep me', 'utf8')

    const beforeStatus = await worker.request('work.skill.status', {})
    assert.ok(beforeStatus.sourceHash.length === 64)
    assert.equal(
      beforeStatus.targets.find((t) => t.id === 'agents')?.status,
      'missing'
    )

    const syncRes = await worker.request('work.skill.sync', { targets: ['agents', 'claude'] })
    assert.equal(syncRes.synced.length, 2)
    assert.equal(syncRes.synced[0].status, 'installed')
    assert.equal(syncRes.synced[1].status, 'installed')

    // Plant a stale file inside work/ and verify next sync removes it while keeping sibling skill
    const stalePath = path.join(fakeHome, '.agents', 'skills', 'work', 'stale.md')
    fs.writeFileSync(stalePath, 'obsolete', 'utf8')
    const outdatedStatus = await worker.request('work.skill.status', {})
    assert.equal(
      outdatedStatus.targets.find((t) => t.id === 'agents')?.status,
      'outdated'
    )

    const syncCmdOut = await worker.command('work-modes.sync-skill')
    assert.match(String(syncCmdOut), /installed/)
    assert.equal(fs.existsSync(stalePath), false)
    assert.equal(fs.readFileSync(path.join(siblingDir, 'SKILL.md'), 'utf8'), 'keep me')

    // 5. Workspace events refresh status bar and post stateChanged
    const postsBefore = worker.posts.length
    await worker.emit('workspace.changed', {
      context: {
        workspaceId: 'ws-main',
        branch: 'main',
        displayName: 'main',
        terminals: []
      }
    })
    assert.ok(worker.posts.length > postsBefore)
    assert.equal(worker.posts[worker.posts.length - 1].event, 'work.stateChanged')

    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  })

  test('strictly scopes skill sync targets so default sync never writes into Bot folders while explicit bot:/all-bots does', async () => {
    const fakeHome = makeTempDir('wm-scope-home-')
    const diskBotDir = path.join(fakeHome, '.orca', 'bots', 'disk-bot')
    const cliBotDir = path.join(fakeHome, '.orca', 'bots', 'chief-home')
    fs.mkdirSync(diskBotDir, { recursive: true })
    fs.mkdirSync(cliBotDir, { recursive: true })

    const cliRunner: CliRunner = async (args) => {
      if (args[0] === 'bot' && args[1] === 'list') {
        return { stdout: SAMPLE_BOT_LIST_JSON, stderr: '', exitCode: 0 }
      }
      if (args[0] === 'agent' && args[1] === 'installed') {
        return { stdout: SAMPLE_AGENTS_JSON, stderr: '', exitCode: 0 }
      }
      if (args[0] === 'worktree' && args[1] === 'ps') {
        return { stdout: makeSampleWorktreePsJson(), stderr: '', exitCode: 0 }
      }
      return { stdout: '{"ok":true}', stderr: '', exitCode: 0 }
    }

    const host = mockHost({
      settings: {
        defaultBot: 'chief',
        defaultMultiAgents: 'claude,codex',
        multiLineStrategy: 'temp-branch',
        autoRemoveCandidateWorktrees: true,
        skillSyncTargets: 'agents,claude'
      },
      results: {
        'statusBar.update': { ok: true }
      }
    })

    const skillSync = createSkillSyncService({ homeDir: fakeHome, includeDiskBots: true })
    const testMain = {
      default: async (orca: OrcaWorkerApi) => {
        const controller = createWorker(orca, { cliRunner, skillSync })
        await controller.refreshState({ queryCli: false, broadcast: false })
      }
    }

    const worker = await mountWorker(testMain, { host })

    // 1. Inspecting targets displays both global and discovered Bot folders
    const statusBefore = await worker.request('work.skill.status', {})
    assert.deepEqual(
      statusBefore.targets.map((t) => t.id),
      ['agents', 'claude', 'bot:chief-home', 'bot:disk-bot']
    )

    // 2. Default work.skill.sync (empty input) syncs ONLY agents & claude, NOT Bot folders, and preserves Bot rows
    const defaultSync = await worker.request('work.skill.sync', {})
    assert.deepEqual(
      defaultSync.synced.map((t) => t.id),
      ['agents', 'claude']
    )
    assert.deepEqual(
      defaultSync.targets?.map((t) => `${t.id}:${t.status}`),
      [
        'agents:installed',
        'claude:installed',
        'bot:chief-home:missing',
        'bot:disk-bot:missing'
      ]
    )
    assert.equal(fs.existsSync(path.join(cliBotDir, 'skills', 'work')), false)
    assert.equal(fs.existsSync(path.join(diskBotDir, 'skills', 'work')), false)

    // 3. work-modes.sync-skill command also obeys skillSyncTargets strictly and leaves Bot folders untouched
    const cmdOut = await worker.command('work-modes.sync-skill')
    assert.match(String(cmdOut), /~\/\.agents\/skills \(work\* 5 技能\)/)
    assert.match(String(cmdOut), /~\/\.claude\/skills \(work\* 5 技能\)/)
    assert.equal(String(cmdOut).includes('bots/'), false)
    for (const skillName of BUNDLED_SKILL_NAMES) {
      assert.equal(fs.existsSync(path.join(cliBotDir, 'skills', skillName)), false)
      assert.equal(fs.existsSync(path.join(diskBotDir, 'skills', skillName)), false)
    }

    // 4. Explicit bot:<folder> syncs only that specific Bot folder with all 5 skills
    const singleBotSync = await worker.request('work.skill.sync', {
      targets: ['bot:chief-home']
    })
    assert.deepEqual(
      singleBotSync.synced.map((t) => `${t.id}:${t.status}`),
      ['bot:chief-home:installed']
    )
    for (const skillName of BUNDLED_SKILL_NAMES) {
      assert.equal(fs.existsSync(path.join(cliBotDir, 'skills', skillName, 'SKILL.md')), true)
      assert.equal(fs.existsSync(path.join(diskBotDir, 'skills', skillName)), false)
    }

    // 5. Explicit all-bots syncs all Bot folders (CLI + disk) with all 5 skills
    const allBotsSync = await worker.request('work.skill.sync', {
      targets: ['all-bots']
    })
    assert.deepEqual(
      allBotsSync.synced.map((t) => `${t.id}:${t.status}`),
      ['bot:chief-home:installed', 'bot:disk-bot:installed']
    )
    for (const skillName of BUNDLED_SKILL_NAMES) {
      assert.equal(fs.existsSync(path.join(diskBotDir, 'skills', skillName, 'SKILL.md')), true)
    }

    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  })

  test('work.takeover.return only cascades candidates for the returned task slug and never steals sibling task candidates', async () => {
    const fakeHome = makeTempDir('wm-cascade-home-')
    const setCalls: string[][] = []

    const concurrentWorktreePs = JSON.stringify({
      ok: true,
      result: {
        worktrees: [
          {
            workspaceKind: 'folder-workspace',
            worktreeId: 'folder:bot-home-1',
            repoId: 'folder-workspace:bots',
            repo: 'Bots',
            path: '/home/user/.orca/bots/chief-home',
            branch: '',
            isMainWorktree: false,
            bot: 'chief',
            botHome: true,
            parentWorktreeId: null,
            childWorktreeIds: [],
            displayName: 'chief',
            address: { worktree: 'folder:bot-home-1' }
          },
          {
            workspaceKind: 'git',
            worktreeId: 'repo-1::/work/demo',
            repoId: 'repo-1',
            repo: 'demo',
            path: '/work/demo',
            branch: 'refs/heads/main',
            isMainWorktree: true,
            parentWorktreeId: null,
            childWorktreeIds: [],
            displayName: 'main',
            address: { worktree: 'id:repo-1::/work/demo' }
          },
          {
            workspaceKind: 'git',
            worktreeId: 'repo-1::/work/demo-task-auth',
            repoId: 'repo-1',
            repo: 'demo',
            path: '/work/demo-task-auth',
            branch: 'refs/heads/task/auth',
            isMainWorktree: false,
            parentWorktreeId: 'folder:bot-home-1',
            childWorktreeIds: [],
            displayName: 'auth',
            parent: { selector: 'folder:bot-home-1' },
            address: { worktree: 'id:repo-1::/work/demo-task-auth' }
          },
          {
            workspaceKind: 'git',
            worktreeId: 'repo-1::/work/demo-ml-auth-claude-1',
            repoId: 'repo-1',
            repo: 'demo',
            path: '/work/demo-ml-auth-claude-1',
            branch: 'refs/heads/ml/auth/claude-1',
            isMainWorktree: false,
            parentWorktreeId: 'folder:bot-home-1',
            childWorktreeIds: [],
            displayName: 'auth · claude-1',
            parent: { selector: 'folder:bot-home-1' },
            address: { worktree: 'id:repo-1::/work/demo-ml-auth-claude-1' }
          },
          {
            workspaceKind: 'git',
            worktreeId: 'repo-1::/work/demo-task-cache',
            repoId: 'repo-1',
            repo: 'demo',
            path: '/work/demo-task-cache',
            branch: 'refs/heads/task/cache',
            isMainWorktree: false,
            parentWorktreeId: 'folder:bot-home-1',
            childWorktreeIds: [],
            displayName: 'cache',
            parent: { selector: 'folder:bot-home-1' },
            address: { worktree: 'id:repo-1::/work/demo-task-cache' }
          },
          {
            workspaceKind: 'git',
            worktreeId: 'repo-1::/work/demo-ml-cache-codex-1',
            repoId: 'repo-1',
            repo: 'demo',
            path: '/work/demo-ml-cache-codex-1',
            branch: 'refs/heads/ml/cache/codex-1',
            isMainWorktree: false,
            parentWorktreeId: 'folder:bot-home-1',
            childWorktreeIds: [],
            displayName: 'cache · codex-1',
            parent: { selector: 'folder:bot-home-1' },
            address: { worktree: 'id:repo-1::/work/demo-ml-cache-codex-1' }
          }
        ]
      }
    })

    const cliRunner: CliRunner = async (args) => {
      if (args[0] === 'bot' && args[1] === 'list') {
        return { stdout: SAMPLE_BOT_LIST_JSON, stderr: '', exitCode: 0 }
      }
      if (args[0] === 'agent' && args[1] === 'installed') {
        return { stdout: SAMPLE_AGENTS_JSON, stderr: '', exitCode: 0 }
      }
      if (args[0] === 'worktree' && args[1] === 'ps') {
        return { stdout: concurrentWorktreePs, stderr: '', exitCode: 0 }
      }
      if (args[0] === 'worktree' && args[1] === 'set') {
        setCalls.push([...args])
        return { stdout: '{"ok":true}', stderr: '', exitCode: 0 }
      }
      return { stdout: '{"ok":true}', stderr: '', exitCode: 0 }
    }

    const host = mockHost({
      settings: {
        defaultBot: 'chief',
        defaultMultiAgents: 'claude,codex',
        multiLineStrategy: 'temp-branch',
        autoRemoveCandidateWorktrees: true,
        skillSyncTargets: 'agents,claude'
      },
      results: {
        'statusBar.update': { ok: true }
      }
    })

    const skillSync = createSkillSyncService({ homeDir: fakeHome, includeDiskBots: false })
    const testMain = {
      default: async (orca: OrcaWorkerApi) => {
        const controller = createWorker(orca, { cliRunner, skillSync })
        await controller.refreshState({ queryCli: false, broadcast: false })
      }
    }

    const worker = await mountWorker(testMain, { host })

    const res = await worker.request('work.takeover.return', {
      worktreeId: 'repo-1::/work/demo-task-auth'
    })
    assert.equal(res.ok, true)
    assert.equal(res.returnedChildren, 1)
    assert.equal(setCalls.length, 2)
    // First call returns task/auth to main
    assert.ok(setCalls[0].includes('id:repo-1::/work/demo-task-auth'))
    assert.ok(setCalls[0].includes('id:repo-1::/work/demo'))
    // Second call cascades ONLY ml/auth/claude-1 under task/auth
    assert.ok(setCalls[1].includes('id:repo-1::/work/demo-ml-auth-claude-1'))
    assert.ok(setCalls[1].includes('id:repo-1::/work/demo-task-auth'))
    // Must NEVER touch ml/cache/codex-1 or task/cache
    assert.equal(
      setCalls.some((call) => call.some((arg) => arg.includes('cache'))),
      false
    )

    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  })

  test('work.takeover.return cascades ml/<slug>/* child when Orca puts folder:<uuid> only in parent.selector (parentWorktreeId: null)', async () => {
    const fakeHome = makeTempDir('wm-parent-selector-home-')
    const setCalls: string[][] = []

    const realOrcaShapedPs = JSON.stringify({
      ok: true,
      result: {
        worktrees: [
          {
            workspaceKind: 'folder-workspace',
            worktreeId: 'folder:bot-1',
            repoId: 'folder-workspace:bots',
            repo: 'Bots',
            path: '/home/user/.orca/bots/chief-home',
            branch: '',
            isMainWorktree: false,
            bot: 'chief',
            botHome: true,
            parentWorktreeId: null,
            childWorktreeIds: [],
            displayName: 'chief',
            address: { worktree: 'folder:bot-1' }
          },
          {
            workspaceKind: 'git',
            worktreeId: 'repo-1::/work/demo',
            repoId: 'repo-1',
            repo: 'demo',
            path: '/work/demo',
            branch: 'refs/heads/main',
            isMainWorktree: true,
            parentWorktreeId: null,
            childWorktreeIds: [],
            displayName: 'main',
            address: { worktree: 'id:repo-1::/work/demo' }
          },
          {
            workspaceKind: 'git',
            worktreeId: 'repo-1::/work/demo-task-auth',
            repoId: 'repo-1',
            repo: 'demo',
            path: '/work/demo-task-auth',
            branch: 'refs/heads/task/auth',
            isMainWorktree: false,
            parentWorktreeId: null,
            childWorktreeIds: [],
            displayName: 'auth',
            hasHostSidebarActivity: true,
            status: 'active',
            parent: { selector: 'folder:bot-1' },
            address: { worktree: 'id:repo-1::/work/demo-task-auth' }
          },
          {
            workspaceKind: 'git',
            worktreeId: 'repo-1::/work/demo-ml-auth-claude-1',
            repoId: 'repo-1',
            repo: 'demo',
            path: '/work/demo-ml-auth-claude-1',
            branch: 'refs/heads/ml/auth/claude-1',
            isMainWorktree: false,
            parentWorktreeId: null,
            childWorktreeIds: [],
            displayName: 'auth · claude-1',
            hasHostSidebarActivity: true,
            status: 'active',
            parent: { selector: 'folder:bot-1' },
            address: { worktree: 'id:repo-1::/work/demo-ml-auth-claude-1' }
          }
        ]
      }
    })

    const cliRunner: CliRunner = async (args) => {
      if (args[0] === 'bot' && args[1] === 'list') {
        return { stdout: SAMPLE_BOT_LIST_JSON, stderr: '', exitCode: 0 }
      }
      if (args[0] === 'agent' && args[1] === 'installed') {
        return { stdout: SAMPLE_AGENTS_JSON, stderr: '', exitCode: 0 }
      }
      if (args[0] === 'worktree' && args[1] === 'ps') {
        return { stdout: realOrcaShapedPs, stderr: '', exitCode: 0 }
      }
      if (args[0] === 'worktree' && args[1] === 'set') {
        setCalls.push([...args])
        return { stdout: '{"ok":true}', stderr: '', exitCode: 0 }
      }
      return { stdout: '{"ok":true}', stderr: '', exitCode: 0 }
    }

    const host = mockHost({
      settings: {
        defaultBot: 'chief',
        defaultMultiAgents: 'claude,codex',
        multiLineStrategy: 'temp-branch',
        autoRemoveCandidateWorktrees: true,
        skillSyncTargets: 'agents,claude'
      },
      results: {
        'statusBar.update': { ok: true }
      }
    })

    const skillSync = createSkillSyncService({ homeDir: fakeHome, includeDiskBots: false })
    const testMain = {
      default: async (orca: OrcaWorkerApi) => {
        const controller = createWorker(orca, { cliRunner, skillSync })
        await controller.refreshState({ queryCli: false, broadcast: false })
      }
    }

    const worker = await mountWorker(testMain, { host })

    // No stored takeover records exist; task/auth is purely discovered via parent.selector = 'folder:bot-1'
    const res = await worker.request('work.takeover.return', {
      worktreeId: 'repo-1::/work/demo-task-auth'
    })
    assert.equal(res.ok, true)
    assert.equal(res.returnedChildren, 1)
    assert.equal(setCalls.length, 2)
    assert.ok(setCalls[0].includes('id:repo-1::/work/demo-task-auth'))
    assert.ok(setCalls[0].includes('id:repo-1::/work/demo'))
    assert.ok(setCalls[1].includes('id:repo-1::/work/demo-ml-auth-claude-1'))
    assert.ok(setCalls[1].includes('id:repo-1::/work/demo-task-auth'))

    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  })

  test('classifies active vs stale takeovers, counts active only in statusBar, pre-records master takeover, and supports returnBatch (mains first, zero deletions)', async () => {
    const fakeHome = makeTempDir('wm-stale-batch-home-')
    const cliCalls: string[][] = []

    const mixedWorktreePs = JSON.stringify({
      ok: true,
      result: {
        worktrees: [
          {
            workspaceKind: 'folder-workspace',
            worktreeId: 'folder:bot-1',
            repoId: 'folder-workspace:bots',
            repo: 'Bots',
            path: '/home/user/.orca/bots/chief-home',
            branch: '',
            isMainWorktree: false,
            bot: 'chief',
            botHome: true,
            parentWorktreeId: null,
            childWorktreeIds: [],
            displayName: 'chief',
            address: { worktree: 'folder:bot-1' }
          },
          {
            workspaceKind: 'git',
            worktreeId: 'repo-1::/work/demo',
            repoId: 'repo-1',
            repo: 'demo',
            path: '/work/demo',
            branch: 'refs/heads/main',
            isMainWorktree: true,
            parentWorktreeId: null,
            childWorktreeIds: [],
            displayName: 'main',
            hasHostSidebarActivity: false,
            status: 'inactive',
            parent: { selector: 'folder:bot-1' },
            address: { worktree: 'id:repo-1::/work/demo' }
          },
          {
            workspaceKind: 'git',
            worktreeId: 'repo-1::/work/demo-active',
            repoId: 'repo-1',
            repo: 'demo',
            path: '/work/demo-active',
            branch: 'refs/heads/task/active-work',
            isMainWorktree: false,
            parentWorktreeId: null,
            childWorktreeIds: [],
            displayName: 'active-work',
            hasHostSidebarActivity: true,
            status: 'active',
            linkedPR: { number: 20, state: 'OPEN' },
            parent: { selector: 'folder:bot-1' },
            address: { worktree: 'id:repo-1::/work/demo-active' }
          },
          {
            workspaceKind: 'git',
            worktreeId: 'repo-1::/work/demo-merged',
            repoId: 'repo-1',
            repo: 'demo',
            path: '/work/demo-merged',
            branch: 'refs/heads/feat/merged-pr',
            isMainWorktree: false,
            parentWorktreeId: null,
            childWorktreeIds: [],
            displayName: 'merged-pr',
            hasHostSidebarActivity: true,
            status: 'active',
            linkedPR: { number: 12, state: 'MERGED' },
            parent: { selector: 'folder:bot-1' },
            address: { worktree: 'id:repo-1::/work/demo-merged' }
          },
          {
            workspaceKind: 'git',
            worktreeId: 'repo-1::/work/demo-closed',
            repoId: 'repo-1',
            repo: 'demo',
            path: '/work/demo-closed',
            branch: 'refs/heads/feat/closed-pr',
            isMainWorktree: false,
            parentWorktreeId: null,
            childWorktreeIds: [],
            displayName: 'closed-pr',
            hasHostSidebarActivity: false,
            status: 'inactive',
            linkedPR: { number: 9, state: 'CLOSED' },
            parent: { selector: 'folder:bot-1' },
            address: { worktree: 'id:repo-1::/work/demo-closed' }
          },
          {
            workspaceKind: 'git',
            worktreeId: 'repo-1::/work/demo-dormant',
            repoId: 'repo-1',
            repo: 'demo',
            path: '/work/demo-dormant',
            branch: 'refs/heads/feat/dormant',
            isMainWorktree: false,
            parentWorktreeId: null,
            childWorktreeIds: [],
            displayName: 'dormant',
            hasHostSidebarActivity: false,
            status: 'inactive',
            parent: { selector: 'folder:bot-1' },
            address: { worktree: 'id:repo-1::/work/demo-dormant' }
          }
        ]
      }
    })

    // 1. Direct unit test of discoverTakeoversFromWorktrees classification
    const parsed = parseWorktreePs(mixedWorktreePs)
    const discovered = discoverTakeoversFromWorktrees(parsed, {})
    assert.equal(discovered.length, 5)
    const byId = new Map(discovered.map((t) => [t.worktreeId, t]))

    // Main worktree is ALWAYS active (even when inactive/no sidebar activity)
    assert.equal(byId.get('repo-1::/work/demo')?.isMainWorktree, true)
    assert.equal(byId.get('repo-1::/work/demo')?.isStale, false)
    assert.equal(byId.get('repo-1::/work/demo')?.staleReason, null)

    // Active task with OPEN PR -> active
    assert.equal(byId.get('repo-1::/work/demo-active')?.isStale, false)

    // Merged PR -> stale with PR number reason
    assert.equal(byId.get('repo-1::/work/demo-merged')?.isStale, true)
    assert.equal(byId.get('repo-1::/work/demo-merged')?.staleReason, 'PR #12 已合并')

    // Closed PR -> stale with PR number reason
    assert.equal(byId.get('repo-1::/work/demo-closed')?.isStale, true)
    assert.equal(byId.get('repo-1::/work/demo-closed')?.staleReason, 'PR #9 已关闭')

    // Inactive without sidebar activity -> stale dormant reason
    assert.equal(byId.get('repo-1::/work/demo-dormant')?.isStale, true)
    assert.equal(byId.get('repo-1::/work/demo-dormant')?.staleReason, '侧栏已休眠 / 非活跃')

    // 2. Worker integration: status bar counts active only (2), master launch pre-records storage, returnBatch returns mains first with zero deletions
    const cliRunner: CliRunner = async (args) => {
      cliCalls.push([...args])
      if (args[0] === 'bot' && args[1] === 'list') {
        return { stdout: SAMPLE_BOT_LIST_JSON, stderr: '', exitCode: 0 }
      }
      if (args[0] === 'agent' && args[1] === 'installed') {
        return { stdout: SAMPLE_AGENTS_JSON, stderr: '', exitCode: 0 }
      }
      if (args[0] === 'worktree' && args[1] === 'ps') {
        return { stdout: mixedWorktreePs, stderr: '', exitCode: 0 }
      }
      return { stdout: '{"ok":true}', stderr: '', exitCode: 0 }
    }

    const host = mockHost({
      settings: {
        defaultBot: 'chief',
        defaultMultiAgents: 'claude,codex',
        multiLineStrategy: 'temp-branch',
        autoRemoveCandidateWorktrees: true,
        skillSyncTargets: 'agents,claude'
      },
      results: {
        'project.list': {
          projects: [
            { id: 'repo-1', name: 'demo', kind: 'git', hostId: 'local', path: '/work/demo' }
          ],
          truncated: false
        },
        'workspace.list': {
          workspaces: [
            {
              id: 'ws-main',
              kind: 'worktree',
              name: 'main',
              project: 'demo',
              projectId: 'repo-1',
              path: '/work/demo',
              branch: 'main',
              hostId: 'local'
            }
          ],
          truncated: false
        },
        'workspace.readContext': {
          workspaceId: 'ws-main',
          branch: 'main',
          displayName: 'main',
          terminals: []
        },
        'notifications.show': { delivered: true },
        'statusBar.update': { ok: true }
      }
    })

    const skillSync = createSkillSyncService({ homeDir: fakeHome, includeDiskBots: false })
    const testMain = {
      default: async (orca: OrcaWorkerApi) => {
        const controller = createWorker(orca, { cliRunner, skillSync })
        await controller.refreshState({ queryCli: false, broadcast: false })
      }
    }

    const worker = await mountWorker(testMain, { host })

    await worker.request('work.bootstrap', {})
    const statusCalls = host.callsOf('statusBar.update') as Array<{
      text: string
      tone: string
      tooltip: string
    }>
    const latestStatus = statusCalls[statusCalls.length - 1]
    assert.equal(latestStatus.text, 'Work Modes · 2 移交中')
    assert.equal(latestStatus.tone, 'warning')
    assert.match(latestStatus.tooltip, /2 active takeover/)
    assert.match(latestStatus.tooltip, /3 historical\/dormant/)

    // list-takeovers distinguishes active vs historical/dormant
    const listOut = String(await worker.command('work-modes.list-takeovers'))
    assert.match(listOut, /Active takeovers \(2\)/)
    assert.match(listOut, /Historical \/ dormant Bot worktrees \(3\)/)
    assert.match(listOut, /PR #12 已合并/)

    // work.launch with takeoverTarget: 'master' pre-records storage with originParentWorktreeId: null and isMainWorktree: true
    const masterLaunch = await worker.request('work.launch', {
      mode: 'take',
      projectId: 'repo-1',
      projectName: 'demo',
      requirement: 'Take over main repo',
      takeoverTarget: 'master',
      botName: 'chief',
      dispatchTarget: 'bot'
    })
    assert.equal(masterLaunch.ok, true)
    assert.match(masterLaunch.command, /--master/)
    const storedTakeovers = host.data().storage.takeovers as Record<
      string,
      { originParentWorktreeId: string | null; originParentLabel: string; isMainWorktree: boolean; botName: string; kept: boolean }
    >
    assert.ok(storedTakeovers['ws-main'])
    assert.equal(storedTakeovers['ws-main'].originParentWorktreeId, null)
    assert.equal(storedTakeovers['ws-main'].originParentLabel, 'Project top-level (--no-parent)')
    assert.equal(storedTakeovers['ws-main'].isMainWorktree, true)
    assert.equal(storedTakeovers['ws-main'].botName, 'chief')
    assert.equal(storedTakeovers['ws-main'].kept, false)

    // work.takeover.returnBatch returns main worktree FIRST (--no-parent), then children under main, with zero deletions
    cliCalls.length = 0
    const batchRes = await worker.request('work.takeover.returnBatch', {
      worktreeIds: [
        'repo-1::/work/demo-merged',
        'repo-1::/work/demo-dormant',
        'repo-1::/work/demo'
      ]
    })
    assert.equal(batchRes.ok, true)
    assert.equal(batchRes.returned, 3)
    assert.equal(batchRes.failed, 0)

    const setCalls = cliCalls.filter((c) => c[0] === 'worktree' && c[1] === 'set')
    const rmCalls = cliCalls.filter((c) => c[0] === 'worktree' && c[1] === 'rm')
    assert.equal(rmCalls.length, 0)
    assert.equal(setCalls.length, 3)
    // First call MUST be the main worktree with --no-parent
    assert.ok(setCalls[0].includes('id:repo-1::/work/demo'))
    assert.ok(setCalls[0].includes('--no-parent'))
    // Subsequent calls return child worktrees under the main worktree
    assert.ok(setCalls[1].includes('id:repo-1::/work/demo-merged'))
    assert.ok(setCalls[1].includes('id:repo-1::/work/demo'))
    assert.ok(setCalls[2].includes('id:repo-1::/work/demo-dormant'))
    assert.ok(setCalls[2].includes('id:repo-1::/work/demo'))

    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  })

  test('5-skill bundle syncs cleanly, upgrades legacy single-work install, ignores sibling decoys, and uninstalls safely via CLI', () => {
    const sourceRoot = resolveDefaultSkillSourceDir()
    const sourceBundle = computeBundleHash(sourceRoot)

    // 1. All 5 bundled skill directories exist in repo with SKILL.md
    assert.deepEqual([...BUNDLED_SKILL_NAMES], [
      'work',
      'work-op',
      'work-take',
      'work-multi',
      'work-return'
    ])
    assert.ok(sourceBundle.hash && sourceBundle.hash.length === 64)
    assert.deepEqual(sourceBundle.missingSkills, [])
    assert.equal(sourceBundle.presentSkills.length, 5)
    for (const skillName of BUNDLED_SKILL_NAMES) {
      assert.equal(fs.existsSync(path.join(sourceRoot, skillName, 'SKILL.md')), true)
    }

    // 2. Prepare temp skills root with an unmanaged sibling decoy + legacy v0.1.2 single `work/` dir
    const tempRoot = makeTempDir('wm-bundle-root-')
    const decoyDir = path.join(tempRoot, 'keep-me')
    const decoyFile = path.join(decoyDir, 'SKILL.md')
    fs.mkdirSync(decoyDir, { recursive: true })
    fs.writeFileSync(decoyFile, '# keep-me sibling skill\n', 'utf8')

    const service = createSkillSyncService({
      homeDir: makeTempDir('wm-bundle-home-'),
      includeDiskBots: false
    })

    // With only decoy present, status is 'missing', fileCount is 0, targetHash is null
    const missingCheck = service.inspectTargets([`dest:${tempRoot}`])
    assert.equal(missingCheck.targets.length, 1)
    assert.equal(missingCheck.targets[0].status, 'missing')
    assert.equal(missingCheck.targets[0].targetHash, null)
    assert.equal(missingCheck.targets[0].fileCount, 0)

    // Plant legacy single `work/SKILL.md` only -> must inspect as 'outdated' (ignoring decoy)
    const legacyWorkDir = path.join(tempRoot, 'work')
    fs.mkdirSync(legacyWorkDir, { recursive: true })
    fs.writeFileSync(path.join(legacyWorkDir, 'SKILL.md'), '# legacy v0.1.2\n', 'utf8')

    const legacyCheck = service.inspectTargets([`dest:${tempRoot}`])
    assert.equal(legacyCheck.targets[0].status, 'outdated')
    assert.equal(legacyCheck.targets[0].fileCount, 1)

    // Sync upgrades legacy install to 'installed' with all 5 subdirs present & decoy untouched
    const syncResult = service.syncTargets([`dest:${tempRoot}`])
    assert.equal(syncResult.synced.length, 1)
    assert.equal(syncResult.synced[0].status, 'installed')
    assert.equal(syncResult.synced[0].targetHash, sourceBundle.hash)
    assert.equal(syncResult.synced[0].fileCount, sourceBundle.files.length)
    for (const skillName of BUNDLED_SKILL_NAMES) {
      assert.equal(fs.existsSync(path.join(tempRoot, skillName, 'SKILL.md')), true)
    }
    assert.equal(fs.readFileSync(decoyFile, 'utf8'), '# keep-me sibling skill\n')

    // 3. CLI script check -> sync -> uninstall lifecycle leaves keep-me untouched
    const scriptPath = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '..',
      'scripts',
      'install-skill.mjs'
    )

    const cliCheckInstalled = JSON.parse(
      execFileSync(process.execPath, [scriptPath, '--dest', tempRoot, '--check', '--json'], {
        encoding: 'utf8'
      })
    ) as { ok: boolean; targets: Array<{ status: string; fileCount: number }> }
    assert.equal(cliCheckInstalled.ok, true)
    assert.equal(cliCheckInstalled.targets[0].status, 'installed')
    assert.equal(cliCheckInstalled.targets[0].fileCount, sourceBundle.files.length)

    const cliUninstall = JSON.parse(
      execFileSync(process.execPath, [scriptPath, '--dest', tempRoot, '--uninstall', '--json'], {
        encoding: 'utf8'
      })
    ) as { ok: boolean; targets: Array<{ removed: boolean; removedSkills: string[] }> }
    assert.equal(cliUninstall.ok, true)
    assert.equal(cliUninstall.targets[0].removed, true)
    assert.deepEqual(cliUninstall.targets[0].removedSkills, [...BUNDLED_SKILL_NAMES])
    for (const skillName of BUNDLED_SKILL_NAMES) {
      assert.equal(fs.existsSync(path.join(tempRoot, skillName)), false)
    }
    // Root directory AND decoy sibling MUST still exist untouched
    assert.equal(fs.existsSync(tempRoot), true)
    assert.equal(fs.readFileSync(decoyFile, 'utf8'), '# keep-me sibling skill\n')

    const cliCheckMissing = JSON.parse(
      execFileSync(process.execPath, [scriptPath, '--dest', tempRoot, '--check', '--json'], {
        encoding: 'utf8'
      })
    ) as { ok: boolean; targets: Array<{ status: string; fileCount: number }> }
    assert.equal(cliCheckMissing.ok, true)
    assert.equal(cliCheckMissing.targets[0].status, 'missing')
    assert.equal(cliCheckMissing.targets[0].fileCount, 0)
  })

  test('discoverTakeoversFromWorktrees detects botOwner-locked roots without double-counting nested ml/* candidates', () => {
    const botOwnedPs = JSON.stringify({
      ok: true,
      result: {
        worktrees: [
          {
            workspaceKind: 'folder-workspace',
            worktreeId: 'folder:bot-home-1',
            repoId: 'folder-workspace:bots',
            repo: 'Bots',
            path: '/home/user/.orca/bots/chief-home',
            branch: '',
            isMainWorktree: false,
            bot: 'chief',
            botHome: true,
            parentWorktreeId: null,
            childWorktreeIds: [],
            displayName: 'chief',
            address: { worktree: 'folder:bot-home-1' }
          },
          {
            workspaceKind: 'git',
            worktreeId: 'repo-1::/work/demo',
            repoId: 'repo-1',
            repo: 'demo',
            path: '/work/demo',
            branch: 'refs/heads/main',
            isMainWorktree: true,
            bot: null,
            parentWorktreeId: null,
            childWorktreeIds: ['repo-1::/work/demo-multi-smoke'],
            displayName: 'main',
            address: { worktree: 'id:repo-1::/work/demo' }
          },
          {
            workspaceKind: 'git',
            worktreeId: 'repo-1::/work/demo-multi-smoke',
            repoId: 'repo-1',
            repo: 'demo',
            path: '/work/demo-multi-smoke',
            branch: 'refs/heads/task/multi-smoke',
            isMainWorktree: false,
            bot: 'chief',
            parentWorktreeId: 'repo-1::/work/demo',
            childWorktreeIds: [
              'repo-1::/work/demo-ml-claude-1',
              'repo-1::/work/demo-ml-codex-1'
            ],
            displayName: 'multi-smoke',
            hasHostSidebarActivity: true,
            status: 'active',
            parent: { selector: 'id:repo-1::/work/demo' },
            address: { worktree: 'id:repo-1::/work/demo-multi-smoke' }
          },
          {
            workspaceKind: 'git',
            worktreeId: 'repo-1::/work/demo-ml-claude-1',
            repoId: 'repo-1',
            repo: 'demo',
            path: '/work/demo-ml-claude-1',
            branch: 'refs/heads/ml/multi-smoke/claude-1',
            isMainWorktree: false,
            bot: 'chief',
            parentWorktreeId: 'repo-1::/work/demo-multi-smoke',
            childWorktreeIds: [],
            displayName: 'multi-smoke · claude-1',
            hasHostSidebarActivity: true,
            status: 'active',
            parent: { selector: 'id:repo-1::/work/demo-multi-smoke' },
            address: { worktree: 'id:repo-1::/work/demo-ml-claude-1' }
          },
          {
            workspaceKind: 'git',
            worktreeId: 'repo-1::/work/demo-ml-codex-1',
            repoId: 'repo-1',
            repo: 'demo',
            path: '/work/demo-ml-codex-1',
            branch: 'refs/heads/ml/multi-smoke/codex-1',
            isMainWorktree: false,
            bot: 'chief',
            parentWorktreeId: 'repo-1::/work/demo-multi-smoke',
            childWorktreeIds: [],
            displayName: 'multi-smoke · codex-1',
            hasHostSidebarActivity: true,
            status: 'active',
            parent: { selector: 'id:repo-1::/work/demo-multi-smoke' },
            address: { worktree: 'id:repo-1::/work/demo-ml-codex-1' }
          },
          {
            workspaceKind: 'git',
            worktreeId: 'repo-1::/work/demo-direct-take',
            repoId: 'repo-1',
            repo: 'demo',
            path: '/work/demo-direct-take',
            branch: 'refs/heads/task/direct-take',
            isMainWorktree: false,
            bot: null,
            parentWorktreeId: 'folder:bot-home-1',
            childWorktreeIds: [],
            displayName: 'direct-take',
            hasHostSidebarActivity: true,
            status: 'active',
            parent: { selector: 'folder:bot-home-1' },
            address: { worktree: 'id:repo-1::/work/demo-direct-take' }
          }
        ]
      }
    })

    const parsed = parseWorktreePs(botOwnedPs)
    const takeovers = discoverTakeoversFromWorktrees(parsed, {})
    assert.equal(takeovers.length, 2)

    const lockedRoot = takeovers.find((t) => t.worktreeId === 'repo-1::/work/demo-multi-smoke')
    assert.ok(lockedRoot)
    assert.equal(lockedRoot.botOwnerLocked, true)
    assert.equal(lockedRoot.botName, 'chief')
    assert.equal(lockedRoot.botWorktreeId, 'folder:bot-home-1')
    assert.equal(lockedRoot.originParentWorktreeId, 'repo-1::/work/demo')
    assert.equal(lockedRoot.originParentLabel, 'demo / main')
    assert.deepEqual(lockedRoot.childWorktreeIds.sort(), [
      'repo-1::/work/demo-ml-claude-1',
      'repo-1::/work/demo-ml-codex-1'
    ])

    // Nested ml/* candidates MUST NOT be emitted as separate takeover roots
    assert.equal(
      takeovers.some((t) => t.worktreeId.includes('ml-claude-1') || t.worktreeId.includes('ml-codex-1')),
      false
    )

    // Direct Bot-home parented takeover keeps botOwnerLocked = false
    const directTake = takeovers.find((t) => t.worktreeId === 'repo-1::/work/demo-direct-take')
    assert.ok(directTake)
    assert.equal(directTake.botOwnerLocked, false)
  })

  test('work.takeover.return and returnBatch re-check post-return botOwner and report stillBotOwned honestly', async () => {
    const fakeHome = makeTempDir('wm-still-bot-home-')
    let keepBotOwnerAfterReturn = true

    const makePs = () =>
      JSON.stringify({
        ok: true,
        result: {
          worktrees: [
            {
              workspaceKind: 'folder-workspace',
              worktreeId: 'folder:bot-home-1',
              repoId: 'folder-workspace:bots',
              repo: 'Bots',
              path: '/home/user/.orca/bots/chief-home',
              branch: '',
              isMainWorktree: false,
              bot: 'chief',
              botHome: true,
              parentWorktreeId: null,
              childWorktreeIds: [],
              displayName: 'chief',
              address: { worktree: 'folder:bot-home-1' }
            },
            {
              workspaceKind: 'git',
              worktreeId: 'repo-1::/work/demo',
              repoId: 'repo-1',
              repo: 'demo',
              path: '/work/demo',
              branch: 'refs/heads/main',
              isMainWorktree: true,
              bot: null,
              parentWorktreeId: null,
              childWorktreeIds: [],
              displayName: 'main',
              address: { worktree: 'id:repo-1::/work/demo' }
            },
            {
              workspaceKind: 'git',
              worktreeId: 'repo-1::/work/demo-locked-1',
              repoId: 'repo-1',
              repo: 'demo',
              path: '/work/demo-locked-1',
              branch: 'refs/heads/task/locked-1',
              isMainWorktree: false,
              bot: keepBotOwnerAfterReturn ? 'chief' : null,
              parentWorktreeId: 'repo-1::/work/demo',
              childWorktreeIds: [],
              displayName: 'locked-1',
              hasHostSidebarActivity: true,
              status: 'active',
              parent: { selector: 'id:repo-1::/work/demo' },
              address: { worktree: 'id:repo-1::/work/demo-locked-1' }
            },
            {
              workspaceKind: 'git',
              worktreeId: 'repo-1::/work/demo-normal-1',
              repoId: 'repo-1',
              repo: 'demo',
              path: '/work/demo-normal-1',
              branch: 'refs/heads/task/normal-1',
              isMainWorktree: false,
              bot: null,
              parentWorktreeId: 'folder:bot-home-1',
              childWorktreeIds: [],
              displayName: 'normal-1',
              hasHostSidebarActivity: true,
              status: 'active',
              parent: { selector: 'folder:bot-home-1' },
              address: { worktree: 'id:repo-1::/work/demo-normal-1' }
            }
          ]
        }
      })

    const cliRunner: CliRunner = async (args) => {
      if (args[0] === 'bot' && args[1] === 'list') {
        return { stdout: SAMPLE_BOT_LIST_JSON, stderr: '', exitCode: 0 }
      }
      if (args[0] === 'agent' && args[1] === 'installed') {
        return { stdout: SAMPLE_AGENTS_JSON, stderr: '', exitCode: 0 }
      }
      if (args[0] === 'worktree' && args[1] === 'ps') {
        return { stdout: makePs(), stderr: '', exitCode: 0 }
      }
      return { stdout: '{"ok":true}', stderr: '', exitCode: 0 }
    }

    const host = mockHost({
      settings: {
        defaultBot: 'chief',
        defaultMultiAgents: 'claude,codex',
        multiLineStrategy: 'temp-branch',
        autoRemoveCandidateWorktrees: true,
        skillSyncTargets: 'agents,claude'
      },
      results: {
        'statusBar.update': { ok: true }
      }
    })

    const skillSync = createSkillSyncService({ homeDir: fakeHome, includeDiskBots: false })
    const testMain = {
      default: async (orca: OrcaWorkerApi) => {
        const controller = createWorker(orca, { cliRunner, skillSync })
        await controller.refreshState({ queryCli: false, broadcast: false })
      }
    }

    const worker = await mountWorker(testMain, { host })

    // 1. Single return when botOwner persists after reparent -> stillBotOwned: true with sidebar right-click guidance
    const lockedRes = await worker.request('work.takeover.return', {
      worktreeId: 'repo-1::/work/demo-locked-1'
    })
    assert.equal(lockedRes.ok, true)
    assert.equal(lockedRes.stillBotOwned, true)
    assert.match(lockedRes.message, /父级与子级 → 移至项目/)

    // 2. Single return when botOwner is cleared -> stillBotOwned: false
    const normalRes = await worker.request('work.takeover.return', {
      worktreeId: 'repo-1::/work/demo-normal-1'
    })
    assert.equal(normalRes.ok, true)
    assert.equal(normalRes.stillBotOwned, false)
    assert.equal(normalRes.message.includes('父级与子级 → 移至项目'), false)

    // 3. Batch return with 1 locked + 1 normal -> stillBotOwnedCount: 1 with guidance
    const batchLockedRes = await worker.request('work.takeover.returnBatch', {
      worktreeIds: ['repo-1::/work/demo-locked-1', 'repo-1::/work/demo-normal-1']
    })
    assert.equal(batchLockedRes.ok, true)
    assert.equal(batchLockedRes.returned, 2)
    assert.equal(batchLockedRes.stillBotOwnedCount, 1)
    assert.match(batchLockedRes.message, /父级与子级 → 移至项目/)

    // 4. When botOwner is cleared on all worktrees -> stillBotOwned: false and stillBotOwnedCount: 0
    keepBotOwnerAfterReturn = false
    const clearedRes = await worker.request('work.takeover.return', {
      worktreeId: 'repo-1::/work/demo-locked-1'
    })
    assert.equal(clearedRes.ok, true)
    assert.equal(clearedRes.stillBotOwned, false)

    const batchClearedRes = await worker.request('work.takeover.returnBatch', {
      worktreeIds: ['repo-1::/work/demo-locked-1', 'repo-1::/work/demo-normal-1']
    })
    assert.equal(batchClearedRes.ok, true)
    assert.equal(batchClearedRes.stillBotOwnedCount, 0)
    assert.equal(batchClearedRes.message.includes('父级与子级 → 移至项目'), false)

    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  })

  test('parseCreatedWorktree parses project-owned and botOwner responses', () => {
    const clean = parseCreatedWorktree(
      JSON.stringify({
        ok: true,
        result: {
          worktree: {
            id: 'repo-1::C:/work/demo/task-a',
            path: 'C:/work/demo/task-a',
            branch: 'refs/heads/task/task-a',
            displayName: 'task-a'
          }
        }
      })
    )
    assert.ok(clean)
    assert.equal(clean.worktreeId, 'repo-1::C:/work/demo/task-a')
    assert.equal(clean.selector, 'id:repo-1::C:/work/demo/task-a')
    assert.equal(clean.branch, 'task/task-a')
    assert.equal(clean.bot, null)

    const botOwned = parseCreatedWorktree(
      JSON.stringify({
        ok: true,
        result: {
          worktree: {
            id: 'repo-1::C:/work/demo/task-b',
            path: 'C:/work/demo/task-b',
            branch: 'refs/heads/task/task-b',
            displayName: 'task-b',
            botOwner: { botId: 'bot-1', how: 'created' }
          }
        }
      })
    )
    assert.ok(botOwned)
    assert.equal(botOwned.bot, 'bot-1')
  })

  test('op mode pre-creation reuses project-owned worktree, skips Bot-owned worktree, aborts on error, and does not run in take/folder mode', async () => {
    const fakeHome = makeTempDir('wm-op-precreate-home-')
    let createMode: 'ok' | 'fail' | 'bot-owned' = 'ok'
    const cliCalls: { args: readonly string[]; bodyFileContent?: string }[] = []

    const psWithExisting = JSON.stringify({
      ok: true,
      result: {
        worktrees: [
          {
            workspaceKind: 'folder-workspace',
            worktreeId: 'folder:bot-home-1',
            repoId: 'folder-workspace:bots',
            repo: 'Bots',
            path: '/home/user/.orca/bots/chief-home',
            branch: '',
            isMainWorktree: false,
            bot: 'chief',
            botHome: true,
            parentWorktreeId: null,
            childWorktreeIds: [],
            displayName: 'chief',
            address: { worktree: 'folder:bot-home-1' }
          },
          {
            workspaceKind: 'git',
            worktreeId: 'repo-1::/work/demo',
            repoId: 'repo-1',
            repo: 'demo',
            path: '/work/demo',
            branch: 'refs/heads/main',
            isMainWorktree: true,
            parentWorktreeId: null,
            childWorktreeIds: ['repo-1::/work/demo-reuse'],
            displayName: 'main',
            address: { worktree: 'id:repo-1::/work/demo' }
          },
          {
            workspaceKind: 'git',
            worktreeId: 'repo-1::/work/demo-reuse',
            repoId: 'repo-1',
            repo: 'demo',
            path: '/work/demo-reuse',
            branch: 'refs/heads/task/reuse-existing',
            isMainWorktree: false,
            parentWorktreeId: 'repo-1::/work/demo',
            childWorktreeIds: [],
            displayName: 'reuse-existing',
            address: { worktree: 'id:repo-1::/work/demo-reuse' }
          },
          {
            workspaceKind: 'git',
            worktreeId: 'repo-1::/work/demo-bot-conflict',
            repoId: 'repo-1',
            repo: 'demo',
            path: '/work/demo-bot-conflict',
            branch: 'refs/heads/task/bot-conflict',
            isMainWorktree: false,
            bot: 'chief',
            parentWorktreeId: 'repo-1::/work/demo',
            childWorktreeIds: [],
            displayName: 'bot-conflict',
            address: { worktree: 'id:repo-1::/work/demo-bot-conflict' }
          }
        ]
      }
    })

    const cliRunner: CliRunner = async (args) => {
      let bodyFileContent: string | undefined
      const bodyIdx = args.indexOf('--body-file')
      if (bodyIdx >= 0 && args[bodyIdx + 1]) {
        bodyFileContent = fs.readFileSync(args[bodyIdx + 1], 'utf8')
      }
      cliCalls.push({ args, bodyFileContent })

      if (args[0] === 'bot' && args[1] === 'list') {
        return { stdout: SAMPLE_BOT_LIST_JSON, stderr: '', exitCode: 0 }
      }
      if (args[0] === 'agent' && args[1] === 'installed') {
        return { stdout: SAMPLE_AGENTS_JSON, stderr: '', exitCode: 0 }
      }
      if (args[0] === 'worktree' && args[1] === 'ps') {
        return { stdout: psWithExisting, stderr: '', exitCode: 0 }
      }
      if (args[0] === 'worktree' && args[1] === 'create') {
        if (createMode === 'fail') {
          return { stdout: '', stderr: 'branch creation error', exitCode: 1 }
        }
        const branchIdx = args.indexOf('--branch')
        const branch = branchIdx >= 0 ? args[branchIdx + 1] : 'task/fresh'
        return {
          stdout: JSON.stringify({
            ok: true,
            result: {
              worktree: {
                id: 'repo-1::/work/demo-fresh',
                path: '/work/demo-fresh',
                branch: `refs/heads/${branch}`,
                displayName: 'fresh',
                ...(createMode === 'bot-owned'
                  ? { botOwner: { botId: 'bot-1', how: 'created' } }
                  : {})
              }
            }
          }),
          stderr: '',
          exitCode: 0
        }
      }
      return { stdout: '{"ok":true}', stderr: '', exitCode: 0 }
    }

    const host = mockHost({
      settings: {
        defaultBot: 'chief',
        defaultMultiAgents: 'claude,codex',
        multiLineStrategy: 'temp-branch',
        autoRemoveCandidateWorktrees: true,
        skillSyncTargets: 'agents,claude'
      },
      results: {
        'project.list': {
          projects: [
            { id: 'repo-1', name: 'demo', kind: 'git', hostId: 'local', path: '/work/demo' },
            { id: 'folder-1', name: 'docs', kind: 'folder', hostId: 'local', path: '/work/docs' }
          ],
          truncated: false
        },
        'workspace.list': {
          workspaces: [
            {
              id: 'ws-main',
              kind: 'worktree',
              name: 'main',
              project: 'demo',
              projectId: 'repo-1',
              path: '/work/demo',
              branch: 'main',
              hostId: 'local'
            }
          ],
          truncated: false
        },
        'workspace.readContext': {
          workspaceId: 'ws-main',
          branch: 'main',
          displayName: 'main',
          terminals: []
        },
        'notifications.show': { delivered: true },
        'statusBar.update': { ok: true }
      }
    })

    const skillSync = createSkillSyncService({ homeDir: fakeHome, includeDiskBots: false })
    const testMain = {
      default: async (orca: OrcaWorkerApi) => {
        const controller = createWorker(orca, {
          cliRunner,
          skillSync,
          resolveHeadSha: async () => 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
        })
        await controller.refreshState({ queryCli: false, broadcast: false })
      }
    }
    const worker = await mountWorker(testMain, { host })

    // 1. Reuses existing project-owned task/reuse-existing without calling worktree create
    const reuseRes = await worker.request('work.launch', {
      mode: 'op',
      projectId: 'repo-1',
      projectName: 'demo',
      requirement: 'Reuse Existing',
      botName: 'chief',
      dispatchTarget: 'bot'
    })
    assert.equal(reuseRes.ok, true)
    assert.equal(reuseRes.taskWorktreeId, 'repo-1::/work/demo-reuse')
    assert.equal(
      cliCalls.filter((c) => c.args[0] === 'worktree' && c.args[1] === 'create').length,
      0
    )

    // 2. Does NOT reuse a Bot-owned worktree with matching slug — calls worktree create instead
    const botConflictRes = await worker.request('work.launch', {
      mode: 'op',
      projectId: 'repo-1',
      projectName: 'demo',
      requirement: 'Bot Conflict',
      botName: 'chief',
      dispatchTarget: 'bot'
    })
    assert.equal(botConflictRes.ok, true)
    assert.equal(botConflictRes.taskWorktreeId, 'repo-1::/work/demo-fresh')
    const createCall = cliCalls.find((c) => c.args[0] === 'worktree' && c.args[1] === 'create')
    assert.ok(createCall)
    assert.ok(createCall.args.includes('--base-branch'))
    assert.ok(createCall.args.includes('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'))

    // 3. Aborts op dispatch without sending handoff if worktree create fails
    const sendsBeforeFail = cliCalls.filter((c) => c.args[0] === 'orchestration' && c.args[1] === 'send').length
    createMode = 'fail'
    const failRes = await worker.request('work.launch', {
      mode: 'op',
      projectId: 'repo-1',
      projectName: 'demo',
      requirement: 'Will Fail',
      botName: 'chief',
      dispatchTarget: 'bot'
    })
    assert.equal(failRes.ok, false)
    assert.match(failRes.message, /botOwner/)
    assert.equal(
      cliCalls.filter((c) => c.args[0] === 'orchestration' && c.args[1] === 'send').length,
      sendsBeforeFail
    )

    // 4. Aborts op dispatch if created worktree unexpectedly carries botOwner
    createMode = 'bot-owned'
    const botOwnedRes = await worker.request('work.launch', {
      mode: 'op',
      projectId: 'repo-1',
      projectName: 'demo',
      requirement: 'Unexpected Bot Owner',
      botName: 'chief',
      dispatchTarget: 'bot'
    })
    assert.equal(botOwnedRes.ok, false)
    assert.match(botOwnedRes.message, /botOwner/)
    assert.equal(
      cliCalls.filter((c) => c.args[0] === 'orchestration' && c.args[1] === 'send').length,
      sendsBeforeFail
    )

    // 5. take mode and folder op mode do NOT call worktree create
    createMode = 'ok'
    const createsBeforeTake = cliCalls.filter((c) => c.args[0] === 'worktree' && c.args[1] === 'create').length
    const takeRes = await worker.request('work.launch', {
      mode: 'take',
      projectId: 'repo-1',
      projectName: 'demo',
      requirement: 'Bot owned task',
      botName: 'chief',
      dispatchTarget: 'bot'
    })
    assert.equal(takeRes.ok, true)
    const folderOpRes = await worker.request('work.launch', {
      mode: 'op',
      projectId: 'folder-1',
      projectName: 'docs',
      requirement: 'Folder task',
      botName: 'chief',
      dispatchTarget: 'bot'
    })
    assert.equal(folderOpRes.ok, true)
    assert.equal(
      cliCalls.filter((c) => c.args[0] === 'worktree' && c.args[1] === 'create').length,
      createsBeforeTake
    )

    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  })
})
