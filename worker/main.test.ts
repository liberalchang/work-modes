import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, assert, describe, mockHost, mountWorker, test } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import { createWorker } from './main'
import {
  discoverTakeoversFromWorktrees,
  enrichBotsWithHomes,
  parseBotList,
  parseInstalledAgents,
  parseWorktreePs,
  type CliRunner
} from './orca-cli'
import { createSkillSyncService } from './skill-sync'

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

    // 3. Dispatch handoff to Bot via temp file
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
    const sendCall = cliCalls.find((c) => c.args[0] === 'orchestration' && c.args[1] === 'send')
    assert.ok(sendCall)
    assert.ok(sendCall.args.includes('bot:chief'))
    assert.match(sendCall.bodyFileContent ?? '', /\[Work Modes Dispatch\]/)
    assert.match(sendCall.bodyFileContent ?? '', /Add metrics endpoint/)
    // Temp file must be deleted after CLI call
    const tmpPath = sendCall.args[sendCall.args.indexOf('--body-file') + 1]
    assert.equal(fs.existsSync(tmpPath), false)

    // 4. Inject command into active terminal
    const termRes = await worker.request('work.launch', {
      mode: 'quick',
      requirement: 'Draft weekly summary',
      dispatchTarget: 'active-terminal'
    })
    assert.equal(termRes.ok, true)
    assert.equal(termRes.terminalId, 'term-99')
    assert.equal(host.callsOf('terminal.sendText').length, 1)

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
})
