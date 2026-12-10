import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync as fsExistsSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { AgentSummary, BotSummary, TakeoverRecord } from '../src/types'

export type CliResult = {
  stdout: string
  stderr: string
  exitCode: number
}

export type CliRunner = (args: readonly string[]) => Promise<CliResult>

export type RawWorktreePsEntry = {
  workspaceKind: 'git' | 'folder' | 'folder-workspace' | string
  worktreeId: string
  repoId: string | null
  repo: string
  path: string
  branch: string
  isMainWorktree: boolean
  parentWorktreeId: string | null
  parentSelector: string | null
  childWorktreeIds: string[]
  displayName: string
  bot: string | null
  botHome: boolean
  selector: string
  hasHostSidebarActivity: boolean
  status: string
  sidebarStatus: string
  linkedPrState: string | null
  linkedPrNumber: number | null
  lastActivityAt: number | null
}

export type StoredTakeoverEntry = {
  worktreeId: string
  selector?: string
  displayName?: string
  branch?: string
  path?: string
  repoId?: string | null
  projectName?: string
  botName?: string
  botWorktreeId?: string
  originParentWorktreeId: string | null
  originParentLabel?: string
  isMainWorktree?: boolean
  kept?: boolean
  recordedAt: number
}

export function resolveOrcaCliCommand(options?: {
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  existsSync?: (p: string) => boolean
}): string {
  const env = options?.env ?? process.env
  const platform = options?.platform ?? process.platform
  const checkExists = options?.existsSync ?? fsExistsSync

  const envCmd = env.ORCA_CLI_COMMAND?.trim()
  if (envCmd && envCmd.length > 0) {
    return envCmd
  }

  if (platform === 'win32') {
    const rawPath = env.PATH ?? env.Path ?? ''
    const pathEntries = rawPath
      .split(';')
      .map((entry) => entry.trim().replace(/^"(.*)"$/, '$1'))
      .filter(Boolean)

    for (const dir of pathEntries) {
      const exeCandidate = path.win32.join(dir, 'orca.exe')
      if (checkExists(exeCandidate)) {
        return exeCandidate
      }
    }

    const localAppData = env.LOCALAPPDATA?.trim()
    if (localAppData) {
      const standardExe = path.win32.join(
        localAppData,
        'Programs',
        'orca',
        'resources',
        'bin',
        'orca.exe'
      )
      if (checkExists(standardExe)) {
        return standardExe
      }
    }

    for (const dir of pathEntries) {
      const cmdCandidate = path.win32.join(dir, 'orca.cmd')
      if (checkExists(cmdCandidate)) {
        return cmdCandidate
      }
    }

    return 'orca'
  }

  if (platform === 'linux') {
    const rawPath = env.PATH ?? ''
    const pathEntries = rawPath
      .split(':')
      .map((entry) => entry.trim())
      .filter(Boolean)

    for (const dir of pathEntries) {
      const candidate = path.posix.join(dir, 'orca-ide')
      if (checkExists(candidate)) {
        return candidate
      }
    }

    return 'orca'
  }

  return 'orca'
}

export function createDefaultCliRunner(command = resolveOrcaCliCommand()): CliRunner {
  return (args: readonly string[]): Promise<CliResult> =>
    new Promise((resolve, reject) => {
      const isWinBatch = process.platform === 'win32' && /\.(cmd|bat)$/i.test(command)
      const file = isWinBatch ? (process.env.ComSpec || 'cmd.exe') : command
      const argv = isWinBatch ? ['/d', '/c', command, ...args] : [...args]

      execFile(
        file,
        argv,
        {
          windowsHide: true,
          maxBuffer: 16 * 1024 * 1024
        },
        (err, stdout, stderr) => {
          if (!err) {
            resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), exitCode: 0 })
            return
          }
          const code = typeof (err as { code?: unknown }).code === 'number'
            ? ((err as { code: number }).code)
            : 1
          if (typeof (err as { code?: unknown }).code === 'string' && !stdout && !stderr) {
            reject(err)
            return
          }
          resolve({
            stdout: String(stdout ?? ''),
            stderr: String(stderr ?? '') || err.message,
            exitCode: code
          })
        }
      )
    })
}

export async function withTempFile<T>(
  prefix: string,
  content: string,
  fn: (filePath: string) => Promise<T>
): Promise<T> {
  const filePath = path.join(os.tmpdir(), `${prefix}-${randomUUID()}.md`)
  await fs.writeFile(filePath, content, 'utf8')
  try {
    return await fn(filePath)
  } finally {
    await fs.rm(filePath, { force: true }).catch(() => undefined)
  }
}

function tryParseJson(raw: string): unknown {
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    return JSON.parse(trimmed)
  } catch {
    const start = trimmed.indexOf('{')
    const end = trimmed.lastIndexOf('}')
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1))
      } catch {
        return null
      }
    }
    return null
  }
}

function stripRefsHeads(branch: unknown): string {
  if (typeof branch !== 'string') return ''
  return branch.replace(/^refs\/heads\//, '')
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function asNullableString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string' && item.length > 0)
}

export function parseBotList(stdout: string): BotSummary[] {
  const parsed = tryParseJson(stdout)
  if (!parsed || typeof parsed !== 'object') return []

  const root = parsed as Record<string, unknown>
  const result = (root.result && typeof root.result === 'object'
    ? (root.result as Record<string, unknown>)
    : root)
  const rawBots = Array.isArray(result.bots) ? result.bots : Array.isArray(parsed) ? parsed : []

  const bots: BotSummary[] = []
  for (const item of rawBots) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const name = asString(row.name).trim()
    if (!name) continue
    bots.push({
      id: asString(row.id, name),
      name,
      agent: asString(row.agent, 'unknown'),
      paused: Boolean(row.paused),
      specialty: asString(row.specialty) || undefined,
      folderName: null,
      worktreeId: null
    })
  }
  return bots
}

export function parseInstalledAgents(stdout: string): AgentSummary[] {
  const parsed = tryParseJson(stdout)
  if (!parsed || typeof parsed !== 'object') return []

  const root = parsed as Record<string, unknown>
  const result = (root.result && typeof root.result === 'object'
    ? (root.result as Record<string, unknown>)
    : root)
  const rawAgents = Array.isArray(result.agents)
    ? result.agents
    : Array.isArray(parsed)
      ? parsed
      : []

  const agents: AgentSummary[] = []
  for (const item of rawAgents) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const id = asString(row.id).trim()
    if (!id) continue
    agents.push({
      id,
      name: asString(row.name, id),
      isDefault: Boolean(row.default ?? row.isDefault)
    })
  }
  return agents
}

export function parseWorktreePs(stdout: string): RawWorktreePsEntry[] {
  const parsed = tryParseJson(stdout)
  if (!parsed || typeof parsed !== 'object') return []

  const root = parsed as Record<string, unknown>
  const result = (root.result && typeof root.result === 'object'
    ? (root.result as Record<string, unknown>)
    : root)
  const rawList = Array.isArray(result.worktrees)
    ? result.worktrees
    : Array.isArray(parsed)
      ? parsed
      : []

  const entries: RawWorktreePsEntry[] = []
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const worktreeId = asString(row.worktreeId).trim()
    if (!worktreeId) continue

    const workspaceKind = asString(row.workspaceKind, 'git')
    const parentObj = row.parent && typeof row.parent === 'object'
      ? (row.parent as Record<string, unknown>)
      : null
    const addressObj = row.address && typeof row.address === 'object'
      ? (row.address as Record<string, unknown>)
      : null
    const linkedPrObj = row.linkedPR && typeof row.linkedPR === 'object'
      ? (row.linkedPR as Record<string, unknown>)
      : null

    const parentSelector = asNullableString(parentObj?.selector)
    const fallbackSelector = workspaceKind === 'folder-workspace' || worktreeId.startsWith('folder:')
      ? worktreeId
      : `id:${worktreeId}`

    entries.push({
      workspaceKind,
      worktreeId,
      repoId: asNullableString(row.repoId),
      repo: asString(row.repo),
      path: asString(row.path),
      branch: stripRefsHeads(row.branch),
      isMainWorktree: Boolean(row.isMainWorktree),
      parentWorktreeId: asNullableString(row.parentWorktreeId),
      parentSelector,
      childWorktreeIds: asStringArray(row.childWorktreeIds),
      displayName: asString(row.displayName, asString(row.repo, worktreeId)),
      bot: asNullableString(row.bot),
      botHome: Boolean(row.botHome),
      selector: asString(addressObj?.worktree, fallbackSelector),
      hasHostSidebarActivity: Boolean(row.hasHostSidebarActivity),
      status: asString(row.status, 'inactive'),
      sidebarStatus: asString(row.sidebarStatus, 'inactive'),
      linkedPrState: linkedPrObj ? asNullableString(linkedPrObj.state) : null,
      linkedPrNumber:
        linkedPrObj && typeof linkedPrObj.number === 'number'
          ? linkedPrObj.number
          : null,
      lastActivityAt: typeof row.lastActivityAt === 'number' ? row.lastActivityAt : null
    })
  }
  return entries
}

export function isBotHomeEntry(entry: RawWorktreePsEntry): boolean {
  return (
    entry.botHome === true ||
    (entry.workspaceKind === 'folder-workspace' &&
      (entry.repo === 'Bots' || Boolean(entry.bot)))
  )
}

export function enrichBotsWithHomes(
  bots: readonly BotSummary[],
  worktrees: readonly RawWorktreePsEntry[]
): BotSummary[] {
  const homesByBotName = new Map<string, RawWorktreePsEntry>()
  for (const entry of worktrees) {
    if (!isBotHomeEntry(entry)) continue
    const key = (entry.bot ?? entry.displayName).trim().toLowerCase()
    if (key) {
      homesByBotName.set(key, entry)
    }
  }

  return bots.map((bot) => {
    const home = homesByBotName.get(bot.name.trim().toLowerCase())
    if (!home) return bot
    const folderName = home.path ? path.basename(home.path) : null
    return {
      ...bot,
      folderName,
      worktreeId: home.worktreeId
    }
  })
}

export function formatWorktreeSelector(worktreeId: string): string {
  if (
    worktreeId.startsWith('id:') ||
    worktreeId.startsWith('identity:') ||
    worktreeId.startsWith('folder:') ||
    worktreeId.startsWith('path:') ||
    worktreeId.startsWith('name:') ||
    worktreeId.startsWith('branch:')
  ) {
    return worktreeId
  }
  return `id:${worktreeId}`
}

export function discoverTakeoversFromWorktrees(
  worktrees: readonly RawWorktreePsEntry[],
  storedMap: Readonly<Record<string, StoredTakeoverEntry>>
): TakeoverRecord[] {
  const botHomes = new Map<string, RawWorktreePsEntry>()
  const botHomesByName = new Map<string, RawWorktreePsEntry>()
  const mainByRepoId = new Map<string, RawWorktreePsEntry>()
  const byWorktreeId = new Map<string, RawWorktreePsEntry>()

  for (const wt of worktrees) {
    byWorktreeId.set(wt.worktreeId, wt)
    if (isBotHomeEntry(wt)) {
      botHomes.set(wt.worktreeId, wt)
      const botKey = (wt.bot ?? wt.displayName).trim().toLowerCase()
      if (botKey) {
        botHomesByName.set(botKey, wt)
      }
    }
    if (wt.isMainWorktree && wt.repoId) {
      mainByRepoId.set(wt.repoId, wt)
    }
  }

  const resolveParentId = (wt: RawWorktreePsEntry): string | null =>
    wt.parentWorktreeId ?? wt.parentSelector?.replace(/^id:/, '') ?? null

  const getDirectBotHome = (wt: RawWorktreePsEntry): RawWorktreePsEntry | undefined => {
    const directBotParent = wt.parentWorktreeId ? botHomes.get(wt.parentWorktreeId) : undefined
    if (directBotParent) return directBotParent
    return wt.parentSelector
      ? botHomes.get(wt.parentSelector.replace(/^id:/, ''))
      : undefined
  }

  const isBotOwnedWorktree = (wt: RawWorktreePsEntry): boolean => {
    if (isBotHomeEntry(wt)) return false
    if (wt.workspaceKind === 'folder-workspace') return false
    if (getDirectBotHome(wt)) return true
    return Boolean(wt.bot && wt.bot.trim().length > 0)
  }

  const childrenByParent = new Map<string, Set<string>>()
  for (const wt of worktrees) {
    const wtParentId = resolveParentId(wt)
    if (wtParentId) {
      let set = childrenByParent.get(wtParentId)
      if (!set) {
        set = new Set<string>()
        childrenByParent.set(wtParentId, set)
      }
      set.add(wt.worktreeId)
    }
    for (const childId of wt.childWorktreeIds) {
      let set = childrenByParent.get(wt.worktreeId)
      if (!set) {
        set = new Set<string>()
        childrenByParent.set(wt.worktreeId, set)
      }
      set.add(childId)
    }
  }

  const takeovers: TakeoverRecord[] = []

  for (const wt of worktrees) {
    if (!isBotOwnedWorktree(wt)) continue

    // Tree-root rule: do not double-count nested Bot-owned children (e.g. ml/<slug>/* under task/<slug>)
    const parentId = resolveParentId(wt)
    const parentWt = parentId ? byWorktreeId.get(parentId) : undefined
    if (parentWt && isBotOwnedWorktree(parentWt)) continue

    const botHome = getDirectBotHome(wt)
    const stored = storedMap[wt.worktreeId]
    const defaultMain = wt.repoId ? mainByRepoId.get(wt.repoId) : undefined
    const inferredOriginParentId =
      defaultMain && defaultMain.worktreeId !== wt.worktreeId ? defaultMain.worktreeId : null

    let botName: string
    let botWorktreeId: string
    let botOwnerLocked: boolean
    let originParentWorktreeId: string | null

    if (botHome) {
      botName = botHome.bot || botHome.displayName || stored?.botName || 'Bot'
      botWorktreeId = botHome.worktreeId
      botOwnerLocked = false
      originParentWorktreeId = stored
        ? stored.originParentWorktreeId
        : inferredOriginParentId
    } else {
      botName = wt.bot!.trim()
      const matchedBotHome = botHomesByName.get(botName.toLowerCase())
      botWorktreeId = matchedBotHome?.worktreeId ?? ''
      botOwnerLocked = true
      originParentWorktreeId = stored
        ? stored.originParentWorktreeId
        : wt.parentWorktreeId &&
            byWorktreeId.has(wt.parentWorktreeId) &&
            !botHomes.has(wt.parentWorktreeId)
          ? wt.parentWorktreeId
          : inferredOriginParentId
    }

    let originParentLabel = 'Project top-level (--no-parent)'
    if (stored?.originParentLabel) {
      originParentLabel = stored.originParentLabel
    } else if (originParentWorktreeId) {
      const originWt = byWorktreeId.get(originParentWorktreeId)
      originParentLabel = originWt
        ? `${originWt.repo || wt.repo} / ${originWt.displayName || originWt.branch || 'main'}`
        : originParentWorktreeId
    }

    const childIds = Array.from(childrenByParent.get(wt.worktreeId) ?? [])
    const prStateLower = wt.linkedPrState?.toLowerCase() ?? null
    const isStale =
      !wt.isMainWorktree &&
      !stored &&
      (prStateLower === 'merged' ||
        prStateLower === 'closed' ||
        (!wt.hasHostSidebarActivity && wt.status === 'inactive'))
    let staleReason: string | null = null
    if (isStale) {
      if (prStateLower === 'merged') {
        staleReason = wt.linkedPrNumber ? `PR #${wt.linkedPrNumber} 已合并` : '关联 PR 已合并'
      } else if (prStateLower === 'closed') {
        staleReason = wt.linkedPrNumber ? `PR #${wt.linkedPrNumber} 已关闭` : '关联 PR 已关闭'
      } else {
        staleReason = '侧栏已休眠 / 非活跃'
      }
    }

    takeovers.push({
      worktreeId: wt.worktreeId,
      selector: wt.selector,
      displayName: wt.displayName || wt.branch || wt.worktreeId,
      branch: wt.branch,
      path: wt.path,
      repoId: wt.repoId,
      projectName: wt.repo || stored?.projectName || 'Unknown project',
      botName,
      botWorktreeId,
      originParentWorktreeId,
      originParentLabel,
      childWorktreeIds: childIds,
      kept: Boolean(stored?.kept),
      source: stored ? 'tracked' : 'discovered',
      recordedAt: stored?.recordedAt ?? null,
      isMainWorktree: wt.isMainWorktree,
      isStale,
      staleReason,
      hasHostSidebarActivity: wt.hasHostSidebarActivity,
      linkedPrState: wt.linkedPrState,
      botOwnerLocked
    })
  }

  return takeovers
}

export type CreatedWorktreeResult = {
  worktreeId: string
  selector: string
  path: string
  branch: string
  displayName: string
  bot: string | null
}

export type OrcaCliClient = {
  listBots(): Promise<BotSummary[]>
  listInstalledAgents(): Promise<AgentSummary[]>
  listWorktrees(): Promise<RawWorktreePsEntry[]>
  createWorktree(params: {
    repoId: string
    name: string
    branch: string
    parentWorktreeSelector: string
    baseBranch?: string | null
  }): Promise<CreatedWorktreeResult>
  sendHandoff(params: { toBot: string; subject: string; body: string }): Promise<CliResult>
  reparentWorktree(params: {
    worktreeSelector: string
    parentWorktreeSelector: string | null
  }): Promise<CliResult>
}

export function parseCreatedWorktree(stdout: string): CreatedWorktreeResult | null {
  const parsed = tryParseJson(stdout)
  if (!parsed || typeof parsed !== 'object') return null

  const root = parsed as Record<string, unknown>
  const result = (root.result && typeof root.result === 'object'
    ? (root.result as Record<string, unknown>)
    : root)
  const rawWt =
    result.worktree && typeof result.worktree === 'object'
      ? (result.worktree as Record<string, unknown>)
      : null
  if (!rawWt) return null

  const worktreeId = asString(rawWt.id, asString(rawWt.worktreeId)).trim()
  if (!worktreeId) return null

  const gitObj =
    rawWt.git && typeof rawWt.git === 'object' ? (rawWt.git as Record<string, unknown>) : null
  const botOwnerObj =
    rawWt.botOwner && typeof rawWt.botOwner === 'object'
      ? (rawWt.botOwner as Record<string, unknown>)
      : null
  const bot = asNullableString(rawWt.bot) ?? (botOwnerObj ? asString(botOwnerObj.botId, 'bot') : null)

  return {
    worktreeId,
    selector: formatWorktreeSelector(worktreeId),
    path: asString(rawWt.path, asString(gitObj?.path)),
    branch: stripRefsHeads(rawWt.branch ?? gitObj?.branch),
    displayName: asString(rawWt.displayName, worktreeId),
    bot
  }
}

export function resolveGitHeadSha(repoPath: string): Promise<string | null> {
  if (!repoPath || !fsExistsSync(repoPath)) {
    return Promise.resolve(null)
  }
  return new Promise((resolve) => {
    execFile(
      'git',
      ['-C', repoPath, 'rev-parse', 'HEAD'],
      { windowsHide: true, maxBuffer: 1024 * 1024 },
      (err, stdout) => {
        if (err) {
          resolve(null)
          return
        }
        const sha = String(stdout ?? '').trim()
        resolve(/^[0-9a-f]{7,40}$/i.test(sha) ? sha : null)
      }
    )
  })
}

export function createOrcaCliClient(runner: CliRunner = createDefaultCliRunner()): OrcaCliClient {
  return {
    async listBots(): Promise<BotSummary[]> {
      const res = await runner(['bot', 'list', '--json'])
      if (res.exitCode !== 0) {
        throw new Error(res.stderr.trim() || `orca bot list failed (exit ${res.exitCode})`)
      }
      return parseBotList(res.stdout)
    },

    async listInstalledAgents(): Promise<AgentSummary[]> {
      const res = await runner(['agent', 'installed', '--json'])
      if (res.exitCode !== 0) {
        throw new Error(res.stderr.trim() || `orca agent installed failed (exit ${res.exitCode})`)
      }
      return parseInstalledAgents(res.stdout)
    },

    async listWorktrees(): Promise<RawWorktreePsEntry[]> {
      const res = await runner(['worktree', 'ps', '--json'])
      if (res.exitCode !== 0) {
        throw new Error(res.stderr.trim() || `orca worktree ps failed (exit ${res.exitCode})`)
      }
      return parseWorktreePs(res.stdout)
    },

    async createWorktree({
      repoId,
      name,
      branch,
      parentWorktreeSelector,
      baseBranch
    }): Promise<CreatedWorktreeResult> {
      const repoSelector = repoId.startsWith('id:') ? repoId : `id:${repoId}`
      const args = [
        'worktree',
        'create',
        '--repo',
        repoSelector,
        '--name',
        name,
        '--branch',
        branch
      ]
      if (baseBranch && baseBranch.trim().length > 0) {
        args.push('--base-branch', baseBranch.trim())
      }
      args.push('--parent-worktree', parentWorktreeSelector, '--json')

      const res = await runner(args)
      if (res.exitCode !== 0) {
        throw new Error(
          res.stderr.trim() || res.stdout.trim() || `orca worktree create failed (exit ${res.exitCode})`
        )
      }
      const created = parseCreatedWorktree(res.stdout)
      if (!created) {
        throw new Error(`orca worktree create returned unexpected output: ${res.stdout.trim() || '(empty)'}`)
      }
      return created
    },

    async sendHandoff({ toBot, subject, body }): Promise<CliResult> {
      const target = toBot.startsWith('bot:') ? toBot : `bot:${toBot}`
      return withTempFile('orca-work-modes-handoff', body, async (filePath) => {
        const res = await runner([
          'orchestration',
          'send',
          '--to',
          target,
          '--type',
          'handoff',
          '--subject',
          subject,
          '--body-file',
          filePath,
          '--json'
        ])
        if (res.exitCode !== 0) {
          throw new Error(
            res.stderr.trim() || res.stdout.trim() || `orca orchestration send failed (exit ${res.exitCode})`
          )
        }
        return res
      })
    },

    async reparentWorktree({ worktreeSelector, parentWorktreeSelector }): Promise<CliResult> {
      const args = ['worktree', 'set', '--worktree', worktreeSelector]
      if (parentWorktreeSelector) {
        args.push('--parent-worktree', parentWorktreeSelector)
      } else {
        args.push('--no-parent')
      }
      args.push('--json')
      const res = await runner(args)
      if (res.exitCode !== 0) {
        throw new Error(
          res.stderr.trim() || res.stdout.trim() || `orca worktree set failed (exit ${res.exitCode})`
        )
      }
      return res
    }
  }
}
