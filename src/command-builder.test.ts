import { assert, describe, test } from 'orca/testing'
import {
  buildHandoffBody,
  buildWorkCommand,
  normalizeAgentList,
  slugifyTask
} from './command-builder'

describe('command-builder', () => {
  test('slugifyTask handles ASCII, Unicode, punctuation, and empty strings', () => {
    assert.equal(slugifyTask('Add Rate Limiting!'), 'add-rate-limiting')
    assert.equal(slugifyTask('   '), 'task')
    const cnSlug = slugifyTask('实现多线开发工作流')
    assert.match(cnSlug, /^task-[a-z0-9]{6}$/)
    assert.equal(slugifyTask('实现多线开发工作流'), cnSlug)
    assert.notEqual(slugifyTask('实现多线开发工作流'), slugifyTask('修复登录状态同步'))
  })

  test('normalizeAgentList trims, lowercases, and deduplicates', () => {
    assert.deepEqual(normalizeAgentList('Claude, codex , claude, '), ['claude', 'codex'])
    assert.deepEqual(normalizeAgentList(['Codex', 'ANTIGRAVITY', 'codex']), ['codex', 'antigravity'])
  })

  test('buildWorkCommand builds canonical commands for all modes and flags', () => {
    assert.equal(
      buildWorkCommand({
        mode: 'quick',
        requirement: 'Summarize meeting notes'
      }),
      '/work quick "Summarize meeting notes"'
    )

    assert.equal(
      buildWorkCommand({
        mode: 'op',
        projectName: 'demo-app',
        requirement: 'Fix auth token refresh'
      }),
      '/work op demo-app "Fix auth token refresh"'
    )

    assert.equal(
      buildWorkCommand({
        mode: 'op',
        projectName: 'demo-app',
        requirement: 'Optimize query planner',
        multiLine: true,
        agents: ['claude', 'codex'],
        strategy: 'pool'
      }),
      '/work op demo-app "Optimize query planner" --multi --agents claude,codex --pool'
    )

    assert.equal(
      buildWorkCommand({
        mode: 'op',
        projectName: 'demo-app',
        requirement: 'Local multi comparison',
        multiLine: true,
        agents: ['claude', 'codex'],
        localCoordinator: true
      }),
      '/work op demo-app "Local multi comparison" --multi --agents claude,codex --local'
    )

    assert.equal(
      buildWorkCommand({
        mode: 'take',
        projectName: 'my project',
        requirement: 'Refactor sidebar',
        multiLine: true,
        agents: ['claude', 'codex'],
        takeoverTarget: 'existing',
        existingWorktreeLabel: 'feat/sidebar'
      }),
      '/work take "my project" "Refactor sidebar" --multi --agents claude,codex --existing feat/sidebar'
    )

    assert.equal(
      buildWorkCommand({
        mode: 'take',
        projectName: 'demo-app',
        requirement: 'Full repo refactor',
        takeoverTarget: 'master'
      }),
      '/work take demo-app "Full repo refactor" --master'
    )
  })

  test('buildHandoffBody includes structured dispatch header and mode protocol', () => {
    const body = buildHandoffBody({
      mode: 'take',
      requirement: 'Add retry backoff',
      projectName: 'demo-app',
      multiLine: true,
      agents: ['claude', 'codex'],
      strategy: 'temp-branch',
      takeoverTarget: 'new',
      project: {
        id: 'repo-1',
        name: 'demo-app',
        kind: 'git',
        hostId: 'local',
        path: '/work/demo-app'
      },
      masterWorkspace: {
        id: 'repo-1::/work/demo-app',
        kind: 'worktree',
        name: 'main',
        project: 'demo-app',
        projectId: 'repo-1',
        path: '/work/demo-app',
        branch: 'main',
        hostId: 'local',
        isMainWorktree: true,
        selector: 'id:repo-1::/work/demo-app'
      }
    })

    assert.match(body, /\[Work Modes Dispatch\]/)
    assert.match(body, /- Mode: take/)
    assert.match(body, /- Multi-line: enabled \(strategy: temp-branch, agents: claude, codex\)/)
    assert.match(body, /- Project: demo-app \(id: repo-1, kind: git\)/)
    assert.match(body, /- Master worktree: id:repo-1::\/work\/demo-app/)
    assert.match(body, /## Requirement\nAdd retry backoff/)
    assert.match(body, /Return to Project, Keep under Bot, or Merge & Clean Up/)
  })

  test('buildHandoffBody formats master takeover and op post-create lineage guardrail', () => {
    const masterBody = buildHandoffBody({
      mode: 'take',
      requirement: 'Move whole repo to Bot',
      projectName: 'demo-app',
      takeoverTarget: 'master',
      masterWorkspace: {
        id: 'repo-1::/work/demo-app',
        kind: 'worktree',
        name: 'main',
        project: 'demo-app',
        projectId: 'repo-1',
        path: '/work/demo-app',
        branch: 'main',
        hostId: 'local',
        isMainWorktree: true,
        selector: 'id:repo-1::/work/demo-app'
      }
    })
    assert.match(masterBody, /- Command: \/work take demo-app "Move whole repo to Bot" --master/)
    assert.match(masterBody, /- Takeover target: project main worktree \(id:repo-1::\/work\/demo-app\)/)
    assert.match(masterBody, /- Origin parent: none \(--no-parent\)/)
    assert.match(
      masterBody,
      /Verify clean main working tree \(`git status --porcelain` empty\), then run `orca worktree set --worktree id:repo-1::\/work\/demo-app --parent-worktree current`\./
    )

    const opBody = buildHandoffBody({
      mode: 'op',
      requirement: 'Add audit log',
      projectName: 'demo-app',
      masterWorkspace: {
        id: 'repo-1::/work/demo-app',
        kind: 'worktree',
        name: 'main',
        project: 'demo-app',
        projectId: 'repo-1',
        path: '/work/demo-app',
        branch: 'main',
        hostId: 'local',
        isMainWorktree: true,
        selector: 'id:repo-1::/work/demo-app'
      }
    })
    assert.match(opBody, /orca worktree ps --json/)
    assert.match(opBody, /parent\.selector/)
    assert.match(opBody, /folder:<uuid>/)
    assert.match(opBody, /orca worktree set --worktree <selector> --parent-worktree "id:repo-1::\/work\/demo-app"/)
  })

  test('buildHandoffBody includes pre-created project worktrees and forbids Bot worktree creation in op mode', () => {
    const singleOpBody = buildHandoffBody({
      mode: 'op',
      requirement: 'Fix calibration X',
      projectName: 'MooeTool',
      baseSha: '2b2e9a0ccdef56d1e0d16d2c31eda2fe7c7355b9',
      masterWorkspace: {
        id: 'repo-m::/work/MooeTool',
        kind: 'worktree',
        name: 'main',
        project: 'MooeTool',
        projectId: 'repo-m',
        path: '/work/MooeTool',
        branch: 'main',
        hostId: 'local',
        isMainWorktree: true,
        selector: 'id:repo-m::/work/MooeTool'
      },
      preparedTaskWorktree: {
        worktreeId: 'repo-m::/work/MooeTool-cal',
        selector: 'id:repo-m::/work/MooeTool-cal',
        branch: 'task/fix-calibration-x',
        path: '/work/MooeTool-cal',
        name: 'fix-calibration-x'
      }
    })
    assert.match(singleOpBody, /- Base SHA: 2b2e9a0ccdef56d1e0d16d2c31eda2fe7c7355b9/)
    assert.match(
      singleOpBody,
      /- Pre-created task worktree: id:repo-m::\/work\/MooeTool-cal \(branch: task\/fix-calibration-x, path: \/work\/MooeTool-cal, owner: project \/ botOwner=null\)/
    )
    assert.match(singleOpBody, /NEVER call `orca worktree create`/)
    assert.match(singleOpBody, /orca orchestration worker-start --worktree "id:repo-m::\/work\/MooeTool-cal"/)

    const multiOpBody = buildHandoffBody({
      mode: 'op',
      requirement: 'Fix calibration X',
      projectName: 'MooeTool',
      multiLine: true,
      agents: ['claude', 'codex'],
      strategy: 'temp-branch',
      masterWorkspace: {
        id: 'repo-m::/work/MooeTool',
        kind: 'worktree',
        name: 'main',
        project: 'MooeTool',
        projectId: 'repo-m',
        path: '/work/MooeTool',
        branch: 'main',
        hostId: 'local',
        isMainWorktree: true,
        selector: 'id:repo-m::/work/MooeTool'
      },
      preparedTaskWorktree: {
        worktreeId: 'repo-m::/work/MooeTool-cal',
        selector: 'id:repo-m::/work/MooeTool-cal',
        branch: 'task/fix-calibration-x',
        path: '/work/MooeTool-cal',
        name: 'fix-calibration-x'
      },
      preparedCandidates: [
        {
          worktreeId: 'repo-m::/work/MooeTool-cal-c1',
          selector: 'id:repo-m::/work/MooeTool-cal-c1',
          branch: 'ml/fix-calibration-x/claude-1',
          path: '/work/MooeTool-cal-c1',
          name: 'fix-calibration-x · claude-1',
          agent: 'claude'
        },
        {
          worktreeId: 'repo-m::/work/MooeTool-cal-c2',
          selector: 'id:repo-m::/work/MooeTool-cal-c2',
          branch: 'ml/fix-calibration-x/codex-2',
          path: '/work/MooeTool-cal-c2',
          name: 'fix-calibration-x · codex-2',
          agent: 'codex'
        }
      ]
    })
    assert.match(multiOpBody, /- Pre-created candidate worktrees \(owner: project \/ botOwner=null\):/)
    assert.match(multiOpBody, /id:repo-m::\/work\/MooeTool-cal-c1/)
    assert.match(multiOpBody, /id:repo-m::\/work\/MooeTool-cal-c2/)
    assert.match(multiOpBody, /NEVER call `orca worktree create`/)
  })
})
