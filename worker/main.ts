import type { JsonValue, OrcaWorkerApi } from 'orca/worker'
import '../src/protocol'
import { buildHandoffBody, buildWorkCommand, normalizeAgentList, slugifyTask } from '../src/command-builder'
import type {
  AgentSummary,
  BootstrapState,
  BotSummary,
  LaunchPayload,
  LaunchResult,
  MultiLineStrategy,
  PreparedWorktreeInfo,
  ProjectSummary,
  SkillSyncTargetStatus,
  TakeoverRecord,
  WorkModesSettings,
  WorkspaceSummary
} from '../src/types'
import {
  createOrcaCliClient,
  discoverTakeoversFromWorktrees,
  enrichBotsWithHomes,
  formatWorktreeSelector,
  isBotHomeEntry,
  resolveGitHeadSha,
  type CliRunner,
  type OrcaCliClient,
  type RawWorktreePsEntry,
  type StoredTakeoverEntry
} from './orca-cli'
import { createSkillSyncService, type SkillSyncService } from './skill-sync'

const STORAGE_TAKEOVERS_KEY = 'takeovers'
const STATUS_BAR_ID = 'work-modes-status'

export type WorkerDeps = {
  cli?: OrcaCliClient
  cliRunner?: CliRunner
  skillSync?: SkillSyncService
  resolveHeadSha?: (repoPath: string) => Promise<string | null>
}

function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

function parseCsv(value: string): string[] {
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

function parseStoredTakeovers(raw: JsonValue | null): Record<string, StoredTakeoverEntry> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, StoredTakeoverEntry> = {}
  for (const [key, val] of Object.entries(raw)) {
    if (!val || typeof val !== 'object' || Array.isArray(val)) continue
    const obj = val as Record<string, JsonValue>
    out[key] = {
      worktreeId: typeof obj.worktreeId === 'string' ? obj.worktreeId : key,
      selector: typeof obj.selector === 'string' ? obj.selector : undefined,
      displayName: typeof obj.displayName === 'string' ? obj.displayName : undefined,
      branch: typeof obj.branch === 'string' ? obj.branch : undefined,
      path: typeof obj.path === 'string' ? obj.path : undefined,
      repoId: typeof obj.repoId === 'string' ? obj.repoId : null,
      projectName: typeof obj.projectName === 'string' ? obj.projectName : undefined,
      botName: typeof obj.botName === 'string' ? obj.botName : undefined,
      botWorktreeId: typeof obj.botWorktreeId === 'string' ? obj.botWorktreeId : undefined,
      originParentWorktreeId:
        typeof obj.originParentWorktreeId === 'string' ? obj.originParentWorktreeId : null,
      originParentLabel:
        typeof obj.originParentLabel === 'string' ? obj.originParentLabel : undefined,
      isMainWorktree: Boolean(obj.isMainWorktree),
      kept: Boolean(obj.kept),
      recordedAt: typeof obj.recordedAt === 'number' ? obj.recordedAt : Date.now()
    }
  }
  return out
}

function serializeStoredTakeovers(map: Record<string, StoredTakeoverEntry>): JsonValue {
  const out: Record<string, JsonValue> = {}
  for (const [key, entry] of Object.entries(map)) {
    out[key] = {
      worktreeId: entry.worktreeId,
      selector: entry.selector ?? null,
      displayName: entry.displayName ?? null,
      branch: entry.branch ?? null,
      path: entry.path ?? null,
      repoId: entry.repoId ?? null,
      projectName: entry.projectName ?? null,
      botName: entry.botName ?? null,
      botWorktreeId: entry.botWorktreeId ?? null,
      originParentWorktreeId: entry.originParentWorktreeId,
      originParentLabel: entry.originParentLabel ?? null,
      isMainWorktree: Boolean(entry.isMainWorktree),
      kept: Boolean(entry.kept),
      recordedAt: entry.recordedAt
    }
  }
  return out
}

function buildFallbackTakeoversFromStorage(
  storedMap: Record<string, StoredTakeoverEntry>
): TakeoverRecord[] {
  return Object.values(storedMap).map((entry) => ({
    worktreeId: entry.worktreeId,
    selector: entry.selector ?? formatWorktreeSelector(entry.worktreeId),
    displayName: entry.displayName ?? entry.branch ?? entry.worktreeId,
    branch: entry.branch ?? '',
    path: entry.path ?? '',
    repoId: entry.repoId ?? null,
    projectName: entry.projectName ?? 'Unknown project',
    botName: entry.botName ?? 'Bot',
    botWorktreeId: entry.botWorktreeId ?? '',
    originParentWorktreeId: entry.originParentWorktreeId,
    originParentLabel: entry.originParentLabel ?? (entry.originParentWorktreeId ?? 'Project top-level (--no-parent)'),
    childWorktreeIds: [],
    kept: Boolean(entry.kept),
    source: 'tracked',
    recordedAt: entry.recordedAt,
    isMainWorktree: Boolean(entry.isMainWorktree),
    isStale: false,
    staleReason: null,
    botOwnerLocked: false
  }))
}

async function readSettings(orca: OrcaWorkerApi): Promise<WorkModesSettings> {
  const raw = await orca.settings.get().catch(() => ({} as Record<string, JsonValue>))
  const strategy: MultiLineStrategy =
    raw.multiLineStrategy === 'pool' ? 'pool' : 'temp-branch'
  return {
    defaultBot: typeof raw.defaultBot === 'string' ? raw.defaultBot : '',
    defaultMultiAgents:
      typeof raw.defaultMultiAgents === 'string' && raw.defaultMultiAgents.trim().length > 0
        ? raw.defaultMultiAgents
        : 'claude,codex',
    multiLineStrategy: strategy,
    autoRemoveCandidateWorktrees:
      typeof raw.autoRemoveCandidateWorktrees === 'boolean'
        ? raw.autoRemoveCandidateWorktrees
        : true,
    skillSyncTargets:
      typeof raw.skillSyncTargets === 'string' && raw.skillSyncTargets.trim().length > 0
        ? raw.skillSyncTargets
        : 'agents,claude'
  }
}

export function createWorker(orca: OrcaWorkerApi, deps: WorkerDeps = {}): {
  refreshState: (options?: { queryCli?: boolean; broadcast?: boolean }) => Promise<{
    takeovers: TakeoverRecord[]
    skillTargets: SkillSyncTargetStatus[]
    activeWorkspaceId: string | null
  }>
} {
  const cli: OrcaCliClient = deps.cli ?? createOrcaCliClient(deps.cliRunner)
  const skillSync: SkillSyncService = deps.skillSync ?? createSkillSyncService()
  const resolveHeadSha = deps.resolveHeadSha ?? resolveGitHeadSha

  let lastActiveWorkspaceId: string | null = null

  async function readStoredTakeovers(): Promise<Record<string, StoredTakeoverEntry>> {
    const raw = await orca.storage.get(STORAGE_TAKEOVERS_KEY).catch(() => null)
    return parseStoredTakeovers(raw)
  }

  async function writeStoredTakeovers(map: Record<string, StoredTakeoverEntry>): Promise<void> {
    await orca.storage.set(STORAGE_TAKEOVERS_KEY, serializeStoredTakeovers(map))
  }

  async function updateStatusBar(takeovers: readonly TakeoverRecord[]): Promise<void> {
    const activeTakeovers = takeovers.filter((item) => !item.isStale)
    const staleCount = takeovers.length - activeTakeovers.length
    const activeCount = activeTakeovers.length
    const unkeptActiveCount = activeTakeovers.filter((item) => !item.kept).length
    const text = activeCount > 0 ? `Work Modes · ${activeCount} 移交中` : 'Work Modes'
    const tone = unkeptActiveCount > 0 ? 'warning' : activeCount > 0 ? 'accent' : 'neutral'
    let tooltip = 'Work Modes launcher & active takeovers'
    if (activeCount > 0) {
      tooltip = `Work Modes: ${activeCount} active takeover(s) (${unkeptActiveCount} pending return)${
        staleCount > 0 ? `; ${staleCount} historical/dormant` : ''
      }`
    } else if (staleCount > 0) {
      tooltip = `Work Modes: 0 active takeovers (${staleCount} historical/dormant)`
    }

    try {
      await orca.host.call('statusBar.update', {
        id: STATUS_BAR_ID,
        text,
        icon: 'layers',
        tone,
        tooltip
      })
    } catch (err) {
      orca.log(`statusBar.update skipped: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  async function inspectSkills(
    settings: WorkModesSettings,
    botFolders: readonly string[] = []
  ): Promise<{ sourceHash: string; targets: SkillSyncTargetStatus[] }> {
    const baseTargets = parseCsv(settings.skillSyncTargets)
    const specs = baseTargets.length > 0 ? baseTargets : ['agents', 'claude']
    return skillSync.inspectTargets(specs, botFolders)
  }

  async function fetchLiveData(warnings: string[]): Promise<{
    projects: ProjectSummary[]
    workspaces: WorkspaceSummary[]
    activeWorkspaceId: string | null
    activeTerminalId: string | null
    bots: BotSummary[]
    agents: AgentSummary[]
    rawWorktrees: RawWorktreePsEntry[]
    cliWorktreesAvailable: boolean
  }> {
    let projects: ProjectSummary[] = []
    let workspaces: WorkspaceSummary[] = []
    let activeWorkspaceId: string | null = null
    let activeTerminalId: string | null = null
    let bots: BotSummary[] = []
    let agents: AgentSummary[] = []
    let rawWorktrees: RawWorktreePsEntry[] = []
    let cliWorktreesAvailable = false

    const [projectRes, workspaceRes, contextRes] = await Promise.allSettled([
      orca.host.call('project.list'),
      orca.host.call('workspace.list'),
      orca.host.call('workspace.readContext')
    ])

    if (projectRes.status === 'fulfilled') {
      projects = projectRes.value.projects.map((p) => ({
        id: p.id,
        name: p.name,
        kind: p.kind,
        hostId: p.hostId,
        path: p.path,
        hidden: p.hidden
      }))
    }

    if (workspaceRes.status === 'fulfilled') {
      workspaces = workspaceRes.value.workspaces.map((w) => ({
        id: w.id,
        kind: w.kind,
        name: w.name,
        project: w.project ?? null,
        projectId: w.projectId ?? null,
        path: w.path,
        branch: w.branch,
        hostId: w.hostId
      }))
    }

    if (contextRes.status === 'fulfilled' && contextRes.value) {
      activeWorkspaceId = contextRes.value.workspaceId ?? null
      activeTerminalId = contextRes.value.terminals[0]?.id ?? null
      lastActiveWorkspaceId = activeWorkspaceId
    }

    const [botsRes, agentsRes, wtPsRes] = await Promise.allSettled([
      cli.listBots(),
      cli.listInstalledAgents(),
      cli.listWorktrees()
    ])

    if (wtPsRes.status === 'fulfilled') {
      rawWorktrees = wtPsRes.value
      cliWorktreesAvailable = true
    } else {
      warnings.push(
        `Could not query Orca worktree lineage via CLI: ${
          wtPsRes.reason instanceof Error ? wtPsRes.reason.message : String(wtPsRes.reason)
        }`
      )
    }

    if (botsRes.status === 'fulfilled') {
      bots = enrichBotsWithHomes(botsRes.value, rawWorktrees)
    } else {
      warnings.push(
        `Could not list Orca Bots via CLI: ${
          botsRes.reason instanceof Error ? botsRes.reason.message : String(botsRes.reason)
        }`
      )
    }

    if (agentsRes.status === 'fulfilled') {
      agents = agentsRes.value
    } else {
      warnings.push(
        `Could not list installed Orca agents via CLI: ${
          agentsRes.reason instanceof Error ? agentsRes.reason.message : String(agentsRes.reason)
        }`
      )
    }

    // Enrich host workspaces with CLI lineage info (isMainWorktree, parentWorktreeId, selector)
    if (rawWorktrees.length > 0) {
      const byNormPath = new Map<string, RawWorktreePsEntry>()
      for (const raw of rawWorktrees) {
        if (raw.path) byNormPath.set(normalizePath(raw.path), raw)
      }
      workspaces = workspaces.map((w) => {
        const match = w.path ? byNormPath.get(normalizePath(w.path)) : undefined
        if (!match) return w
        return {
          ...w,
          isMainWorktree: match.isMainWorktree,
          parentWorktreeId: match.parentWorktreeId,
          selector: match.selector
        }
      })

      // Also include git worktrees from CLI if workspace.list returned empty (e.g. minimal mock host)
      if (workspaces.length === 0) {
        workspaces = rawWorktrees
          .filter((raw) => raw.workspaceKind === 'git')
          .map((raw) => ({
            id: raw.worktreeId,
            kind: 'worktree' as const,
            name: raw.displayName,
            project: raw.repo || null,
            projectId: raw.repoId,
            path: raw.path,
            branch: raw.branch || null,
            hostId: 'local',
            isMainWorktree: raw.isMainWorktree,
            parentWorktreeId: raw.parentWorktreeId,
            selector: raw.selector
          }))
      }
    }

    return {
      projects,
      workspaces,
      activeWorkspaceId,
      activeTerminalId,
      bots,
      agents,
      rawWorktrees,
      cliWorktreesAvailable
    }
  }

  async function refreshState(options?: { queryCli?: boolean; broadcast?: boolean }): Promise<{
    takeovers: TakeoverRecord[]
    skillTargets: SkillSyncTargetStatus[]
    activeWorkspaceId: string | null
  }> {
    const queryCli = options?.queryCli ?? true
    const broadcast = options?.broadcast ?? true
    const settings = await readSettings(orca)
    const storedMap = await readStoredTakeovers()

    let takeovers: TakeoverRecord[]
    let botFolders: string[] = []

    if (queryCli) {
      try {
        const rawWorktrees = await cli.listWorktrees()
        takeovers = discoverTakeoversFromWorktrees(rawWorktrees, storedMap)
        const bots = await cli.listBots().catch(() => [] as BotSummary[])
        botFolders = enrichBotsWithHomes(bots, rawWorktrees)
          .map((b) => b.folderName)
          .filter((f): f is string => Boolean(f))
      } catch {
        takeovers = buildFallbackTakeoversFromStorage(storedMap)
      }
    } else {
      takeovers = buildFallbackTakeoversFromStorage(storedMap)
    }

    await updateStatusBar(takeovers)

    let skillTargets: SkillSyncTargetStatus[] = []
    try {
      const inspected = await inspectSkills(settings, botFolders)
      skillTargets = inspected.targets
    } catch {
      skillTargets = []
    }

    if (broadcast) {
      orca.panels.post('work.stateChanged', {
        takeovers,
        skillTargets,
        activeWorkspaceId: lastActiveWorkspaceId
      })
    }

    return {
      takeovers,
      skillTargets,
      activeWorkspaceId: lastActiveWorkspaceId
    }
  }

  // Register Panel Request Handlers
  orca.panels.handle('work.bootstrap', async (): Promise<BootstrapState> => {
    const warnings: string[] = []
    const [settings, storedMap, live] = await Promise.all([
      readSettings(orca),
      readStoredTakeovers(),
      fetchLiveData(warnings)
    ])

    const takeovers = live.cliWorktreesAvailable
      ? discoverTakeoversFromWorktrees(live.rawWorktrees, storedMap)
      : buildFallbackTakeoversFromStorage(storedMap)

    await updateStatusBar(takeovers)

    const botFolders = live.bots
      .map((b) => b.folderName)
      .filter((f): f is string => Boolean(f))

    let skillSourceHash: string | null = null
    let skillTargets: SkillSyncTargetStatus[] = []
    try {
      const inspected = await inspectSkills(settings, botFolders)
      skillSourceHash = inspected.sourceHash || null
      skillTargets = inspected.targets
    } catch (err) {
      warnings.push(
        `Could not inspect bundled /work skill: ${err instanceof Error ? err.message : String(err)}`
      )
    }

    return {
      projects: live.projects,
      workspaces: live.workspaces,
      activeWorkspaceId: live.activeWorkspaceId,
      activeTerminalId: live.activeTerminalId,
      bots: live.bots,
      agents: live.agents,
      takeovers,
      skillSourceHash,
      skillTargets,
      settings,
      warnings
    }
  })

  orca.panels.handle('work.launch', async (input: LaunchPayload): Promise<LaunchResult> => {
    const settings = await readSettings(orca)
    const requirement = (input.requirement ?? '').trim()
    if (!requirement) {
      return {
        ok: false,
        command: buildWorkCommand(input),
        dispatchTarget: input.dispatchTarget ?? 'bot',
        message: '请输入任务需求后再启动。'
      }
    }

    const agents = normalizeAgentList(
      input.agents && input.agents.length > 0 ? input.agents : settings.defaultMultiAgents
    )
    const dispatchTarget = input.dispatchTarget ?? 'bot'
    const normalizedInput: LaunchPayload = {
      ...input,
      requirement,
      agents: input.multiLine ? agents : [],
      strategy: input.strategy ?? settings.multiLineStrategy,
      dispatchTarget,
      localCoordinator:
        input.mode === 'op' && (input.localCoordinator === true || dispatchTarget === 'active-terminal')
    }

    const command = buildWorkCommand(normalizedInput)

    // Validate folder project guard for take / multi-line
    let project: ProjectSummary | null = null
    let masterWorkspace: WorkspaceSummary | null = null
    let sourceWorkspace: WorkspaceSummary | null = null
    let existingWorkspace: WorkspaceSummary | null = null
    let rawWorktrees: RawWorktreePsEntry[] = []
    let rawMaster: RawWorktreePsEntry | null = null

    if (normalizedInput.mode !== 'quick') {
      const [projectsRes, workspacesRes, contextRes, fetchedWorktrees] = await Promise.all([
        orca.host.call('project.list').catch(() => ({ projects: [], truncated: false })),
        orca.host.call('workspace.list').catch(() => ({ workspaces: [], truncated: false })),
        orca.host.call('workspace.readContext').catch(() => null),
        cli.listWorktrees().catch(() => [] as RawWorktreePsEntry[])
      ])
      rawWorktrees = fetchedWorktrees

      project =
        projectsRes.projects.find(
          (p) =>
            (normalizedInput.projectId && p.id === normalizedInput.projectId) ||
            (normalizedInput.projectName && p.name === normalizedInput.projectName)
        ) ?? null

      if (project && project.kind === 'folder' && (normalizedInput.mode === 'take' || normalizedInput.multiLine)) {
        return {
          ok: false,
          command,
          dispatchTarget,
          message:
            '所选项目为普通文件夹（Folder），不支持 Git worktree 移交或多线分支；请改用 Quick / Operator 或先手动 git init。'
        }
      }

      const rawByNormPath = new Map<string, RawWorktreePsEntry>()
      for (const r of rawWorktrees) {
        if (r.path) rawByNormPath.set(normalizePath(r.path), r)
      }

      const mappedWorkspaces: WorkspaceSummary[] = workspacesRes.workspaces.map((w) => {
        const raw = w.path ? rawByNormPath.get(normalizePath(w.path)) : undefined
        return {
          id: w.id,
          kind: w.kind,
          name: w.name,
          project: w.project ?? null,
          projectId: w.projectId ?? null,
          path: w.path,
          branch: w.branch,
          hostId: w.hostId,
          isMainWorktree: raw?.isMainWorktree,
          parentWorktreeId: raw?.parentWorktreeId,
          selector: raw?.selector
        }
      })

      if (project) {
        masterWorkspace =
          mappedWorkspaces.find((w) => w.projectId === project!.id && w.isMainWorktree) ??
          mappedWorkspaces.find((w) => w.projectId === project!.id) ??
          null
        rawMaster =
          (masterWorkspace?.path ? rawByNormPath.get(normalizePath(masterWorkspace.path)) : undefined) ??
          rawWorktrees.find(
            (r) =>
              r.workspaceKind === 'git' &&
              r.isMainWorktree &&
              (r.repoId === project!.id ||
                (project!.path && normalizePath(r.path) === normalizePath(project!.path)))
          ) ??
          rawWorktrees.find(
            (r) =>
              r.workspaceKind === 'git' &&
              r.isMainWorktree &&
              r.repo.toLowerCase() === project!.name.toLowerCase()
          ) ??
          null
      }

      if (contextRes?.workspaceId) {
        sourceWorkspace =
          mappedWorkspaces.find((w) => w.id === contextRes.workspaceId) ?? null
      }

      if (normalizedInput.existingWorktreeId) {
        const rawExisting = rawWorktrees.find(
          (r) =>
            r.worktreeId === normalizedInput.existingWorktreeId ||
            r.selector === normalizedInput.existingWorktreeId
        )
        const hostExisting = mappedWorkspaces.find(
          (w) =>
            w.id === normalizedInput.existingWorktreeId ||
            w.selector === normalizedInput.existingWorktreeId
        )
        existingWorkspace =
          hostExisting ??
          (rawExisting
            ? {
                id: rawExisting.worktreeId,
                kind: 'worktree',
                name: rawExisting.displayName,
                project: rawExisting.repo || null,
                projectId: rawExisting.repoId,
                path: rawExisting.path,
                branch: rawExisting.branch,
                hostId: 'local',
                isMainWorktree: rawExisting.isMainWorktree,
                parentWorktreeId: rawExisting.parentWorktreeId,
                selector: rawExisting.selector
              }
            : null)
      }
    }

    if (dispatchTarget === 'active-terminal') {
      const ctx = await orca.host.call('workspace.readContext')
      const terminalId = ctx?.terminals[0]?.id ?? null
      if (!terminalId) {
        return {
          ok: false,
          command,
          dispatchTarget,
          message: '当前聚焦工作区没有可用的终端，无法注入命令；请先打开终端或改用派发给 Bot。'
        }
      }
      await orca.host.call('terminal.sendText', {
        terminalId,
        text: command,
        enter: true
      })
      return {
        ok: true,
        command,
        dispatchTarget,
        terminalId,
        message:
          normalizedInput.mode === 'op'
            ? `已将本地协调命令（--local）发送到当前终端 (${terminalId})，由当前项目会话直接协调执行。`
            : `已将命令发送到终端 (${terminalId})。`
      }
    }

    const targetBot = (normalizedInput.botName ?? settings.defaultBot ?? '').trim()
    if (!targetBot) {
      return {
        ok: false,
        command,
        dispatchTarget,
        message: '请选择目标 Bot（或在插件设置中配置 Default Bot）。'
      }
    }

    const slug = slugifyTask(requirement)
    let baseSha: string | null = null
    let preparedTaskWorktree: PreparedWorktreeInfo | null = null
    const preparedCandidates: PreparedWorktreeInfo[] = []

    // In Operator (`op`) mode for Git projects, pre-create project-owned worktree(s) outside any Bot session
    // so Orca leaves `botOwner: null` and keeps the worktree & dispatched worker under the Project sidebar tree.
    if (normalizedInput.mode === 'op' && project && project.kind === 'git') {
      const cliRepoId = rawMaster?.repoId ?? masterWorkspace?.projectId ?? project.id
      const masterSelector =
        rawMaster?.selector ??
        masterWorkspace?.selector ??
        (masterWorkspace ? formatWorktreeSelector(masterWorkspace.id) : null)
      const masterPath = rawMaster?.path ?? masterWorkspace?.path ?? project.path

      if (!cliRepoId || !masterSelector) {
        return {
          ok: false,
          command,
          dispatchTarget,
          message:
            '未解析到项目主工作区，无法在项目侧预创建 Operator 工作树（为避免由 Bot 创建触发 botOwner 锁定，已中止派发）。'
        }
      }

      baseSha = masterPath ? await resolveHeadSha(masterPath) : null

      const botHomeIds = new Set(
        rawWorktrees.filter((r) => isBotHomeEntry(r)).map((r) => r.worktreeId)
      )
      const isProjectOwned = (w: RawWorktreePsEntry): boolean => {
        if (isBotHomeEntry(w)) return false
        if (w.bot && w.bot.trim().length > 0) return false
        const parentId = w.parentWorktreeId ?? w.parentSelector?.replace(/^id:/, '') ?? null
        if (parentId && botHomeIds.has(parentId)) return false
        return true
      }

      const taskBranch = `task/${slug}`
      try {
        const existingTask = rawWorktrees.find(
          (w) =>
            w.workspaceKind === 'git' &&
            w.repoId === cliRepoId &&
            w.branch === taskBranch &&
            isProjectOwned(w)
        )
        if (existingTask) {
          preparedTaskWorktree = {
            worktreeId: existingTask.worktreeId,
            selector: formatWorktreeSelector(existingTask.worktreeId),
            branch: existingTask.branch || taskBranch,
            path: existingTask.path,
            name: existingTask.displayName || slug,
            reused: true
          }
        } else {
          const createdTask = await cli.createWorktree({
            repoId: cliRepoId,
            name: slug,
            branch: taskBranch,
            baseBranch: baseSha,
            parentWorktreeSelector: masterSelector
          })
          if (createdTask.bot) {
            return {
              ok: false,
              command,
              dispatchTarget,
              message: `项目侧创建工作树 ${createdTask.branch || taskBranch} 时意外带有 botOwner（${createdTask.bot}），已中止派发。`
            }
          }
          preparedTaskWorktree = {
            worktreeId: createdTask.worktreeId,
            selector: createdTask.selector,
            branch: createdTask.branch || taskBranch,
            path: createdTask.path,
            name: createdTask.displayName || slug,
            reused: false
          }
        }

        if (normalizedInput.multiLine && normalizedInput.strategy !== 'pool') {
          const candidateAgents = agents.length > 0 ? agents : ['claude', 'codex']
          for (let i = 0; i < candidateAgents.length; i += 1) {
            const agentId = candidateAgents[i]
            const idx = i + 1
            const candidateBranch = `ml/${slug}/${agentId}-${idx}`
            const candidateName = `${slug} · ${agentId}-${idx}`
            const existingCand = rawWorktrees.find(
              (w) =>
                w.workspaceKind === 'git' &&
                w.repoId === cliRepoId &&
                w.branch === candidateBranch &&
                isProjectOwned(w)
            )
            if (existingCand) {
              preparedCandidates.push({
                worktreeId: existingCand.worktreeId,
                selector: formatWorktreeSelector(existingCand.worktreeId),
                branch: existingCand.branch || candidateBranch,
                path: existingCand.path,
                name: existingCand.displayName || candidateName,
                agent: agentId,
                reused: true
              })
            } else {
              const createdCand = await cli.createWorktree({
                repoId: cliRepoId,
                name: candidateName,
                branch: candidateBranch,
                baseBranch: baseSha,
                parentWorktreeSelector: preparedTaskWorktree.selector
              })
              if (createdCand.bot) {
                return {
                  ok: false,
                  command,
                  dispatchTarget,
                  message: `项目侧创建多线候选工作树 ${candidateBranch} 时意外带有 botOwner（${createdCand.bot}），已中止派发。`
                }
              }
              preparedCandidates.push({
                worktreeId: createdCand.worktreeId,
                selector: createdCand.selector,
                branch: createdCand.branch || candidateBranch,
                path: createdCand.path,
                name: createdCand.displayName || candidateName,
                agent: agentId,
                reused: false
              })
            }
          }
        }
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err)
        return {
          ok: false,
          command,
          dispatchTarget,
          message: `项目侧创建 Operator 工作树失败（为避免由 Bot 创建触发 botOwner 锁定，已中止派发）：${detail}`
        }
      }
    }

    const subject = `[Work Modes/${normalizedInput.mode}${normalizedInput.multiLine ? '+multi' : ''}] ${slug}`
    const body = buildHandoffBody({
      ...normalizedInput,
      project,
      masterWorkspace,
      sourceWorkspace,
      existingWorkspace,
      baseSha,
      preparedTaskWorktree,
      preparedCandidates
    })

    await cli.sendHandoff({
      toBot: targetBot,
      subject,
      body
    })

    // Record takeover origin intent when taking over the project master or an existing worktree
    if (normalizedInput.mode === 'take' && normalizedInput.takeoverTarget === 'master' && masterWorkspace) {
      const storedMap = await readStoredTakeovers()
      const wtKey = masterWorkspace.id
      storedMap[wtKey] = {
        worktreeId: wtKey,
        selector: masterWorkspace.selector ?? formatWorktreeSelector(wtKey),
        displayName: masterWorkspace.name,
        branch: masterWorkspace.branch ?? '',
        path: masterWorkspace.path,
        repoId: masterWorkspace.projectId ?? project?.id ?? null,
        projectName: project?.name ?? masterWorkspace.project ?? 'Project',
        botName: targetBot,
        originParentWorktreeId: null,
        originParentLabel: 'Project top-level (--no-parent)',
        isMainWorktree: true,
        kept: false,
        recordedAt: Date.now()
      }
      await writeStoredTakeovers(storedMap)
    } else if (normalizedInput.mode === 'take' && existingWorkspace) {
      const storedMap = await readStoredTakeovers()
      const wtKey = existingWorkspace.id
      storedMap[wtKey] = {
        worktreeId: wtKey,
        selector: existingWorkspace.selector ?? formatWorktreeSelector(wtKey),
        displayName: existingWorkspace.name,
        branch: existingWorkspace.branch ?? '',
        path: existingWorkspace.path,
        repoId: existingWorkspace.projectId ?? project?.id ?? null,
        projectName: project?.name ?? existingWorkspace.project ?? 'Project',
        botName: targetBot,
        originParentWorktreeId: existingWorkspace.parentWorktreeId ?? masterWorkspace?.id ?? null,
        originParentLabel: masterWorkspace
          ? `${project?.name ?? 'Project'} / ${masterWorkspace.name}`
          : 'Project top-level (--no-parent)',
        isMainWorktree: Boolean(existingWorkspace.isMainWorktree),
        kept: false,
        recordedAt: Date.now()
      }
      await writeStoredTakeovers(storedMap)
    }

    if (preparedTaskWorktree) {
      await refreshState({ queryCli: true, broadcast: true }).catch(() => undefined)
    }

    await orca.host
      .call('notifications.show', {
        title: 'Work Modes Dispatched',
        body: preparedTaskWorktree
          ? `Prepared ${preparedTaskWorktree.branch} under project and dispatched ${normalizedInput.mode}${normalizedInput.multiLine ? ' --multi' : ''} task to ${targetBot}`
          : `Sent ${normalizedInput.mode}${normalizedInput.multiLine ? ' --multi' : ''} task to ${targetBot}`
      })
      .catch(() => undefined)

    const preparedMessage = preparedTaskWorktree
      ? preparedCandidates.length > 0
        ? `已在项目侧${preparedTaskWorktree.reused ? '复用' : '创建'} ${preparedTaskWorktree.branch} 及 ${preparedCandidates.length} 个候选工作树（无 botOwner），并按 op --multi 模式派发给 ${targetBot}。`
        : `已在项目侧${preparedTaskWorktree.reused ? '复用' : '创建'} ${preparedTaskWorktree.branch}（无 botOwner），并按 op 模式派发给 ${targetBot}。`
      : `已按 ${normalizedInput.mode}${normalizedInput.multiLine ? ' --multi' : ''} 模式派发给 ${targetBot}。`

    return {
      ok: true,
      command,
      dispatchTarget,
      targetBot,
      taskWorktreeId: preparedTaskWorktree?.worktreeId ?? null,
      taskWorktreeSelector: preparedTaskWorktree?.selector ?? null,
      preparedCandidates: preparedCandidates.length > 0 ? preparedCandidates : undefined,
      message: preparedMessage
    }
  })

  async function returnSingleTakeover(
    worktreeIdInput: string,
    options?: {
      targetParentId?: string | null
      refresh?: boolean
      rawWorktrees?: readonly RawWorktreePsEntry[]
    }
  ): Promise<{
    ok: boolean
    message: string
    returnedChildren: number
    cascadedWorktreeIds: string[]
    stillBotOwned: boolean
  }> {
    const storedMap = await readStoredTakeovers()
    const rawWorktrees = options?.rawWorktrees ?? (await cli.listWorktrees())
    const target = rawWorktrees.find(
      (w) => w.worktreeId === worktreeIdInput || w.selector === worktreeIdInput
    )
    const stored =
      storedMap[worktreeIdInput] ?? (target ? storedMap[target.worktreeId] : undefined)

    if (!target && !stored) {
      return {
        ok: false,
        message: `未找到需要归还的移交工作区：${worktreeIdInput}`,
        returnedChildren: 0,
        cascadedWorktreeIds: [],
        stillBotOwned: false
      }
    }

    const worktreeId = target?.worktreeId ?? stored!.worktreeId
    const worktreeSelector =
      target?.selector ?? stored?.selector ?? formatWorktreeSelector(worktreeId)
    const botWorktreeId =
      target?.parentWorktreeId ??
      target?.parentSelector?.replace(/^id:/, '') ??
      stored?.botWorktreeId ??
      null

    // Resolve target parent: explicit override -> stored origin -> repo main worktree -> null (--no-parent)
    let resolvedParentId: string | null = null
    if (options?.targetParentId !== undefined) {
      resolvedParentId = options.targetParentId
    } else if (stored && stored.originParentWorktreeId !== undefined) {
      resolvedParentId = stored.originParentWorktreeId
    } else if (target?.repoId) {
      const mainWt = rawWorktrees.find(
        (w) => w.repoId === target.repoId && w.isMainWorktree && w.worktreeId !== target.worktreeId
      )
      resolvedParentId = mainWt ? mainWt.worktreeId : null
    }

    const parentEntry = resolvedParentId
      ? rawWorktrees.find((w) => w.worktreeId === resolvedParentId)
      : undefined
    const parentSelector = resolvedParentId
      ? (parentEntry?.selector ?? formatWorktreeSelector(resolvedParentId))
      : null

    await cli.reparentWorktree({
      worktreeSelector,
      parentWorktreeSelector: parentSelector
    })

    // Cascade any unremoved child candidate worktrees that were parented under the Bot directly
    let returnedChildren = 0
    const cascadedWorktreeIds: string[] = []
    const taskSlug = target?.branch.startsWith('task/')
      ? target.branch.slice('task/'.length)
      : null
    const relatedChildren = rawWorktrees.filter((w) => {
      if (w.worktreeId === worktreeId) return false
      const childParentId = w.parentWorktreeId ?? w.parentSelector?.replace(/^id:/, '') ?? null
      if (!botWorktreeId || childParentId !== botWorktreeId) return false
      const isMatchingTaskCandidate =
        Boolean(taskSlug) &&
        w.branch.startsWith(`ml/${taskSlug}/`) &&
        Boolean(target?.repoId) &&
        w.repoId === target?.repoId
      const isListedChildStillUnderBot = Boolean(
        target?.childWorktreeIds.includes(w.worktreeId)
      )
      return isMatchingTaskCandidate || isListedChildStillUnderBot
    })

    for (const child of relatedChildren) {
      await cli.reparentWorktree({
        worktreeSelector: child.selector,
        parentWorktreeSelector: worktreeSelector
      })
      returnedChildren += 1
      cascadedWorktreeIds.push(child.worktreeId)
    }

    // Re-check post-return lineage to detect Orca botOwner locks that CLI worktree set cannot clear
    const afterWorktrees = await cli.listWorktrees().catch(() => [] as RawWorktreePsEntry[])
    const afterTarget = afterWorktrees.find(
      (w) => w.worktreeId === worktreeId || w.selector === worktreeSelector
    )
    const stillBotOwned = Boolean(afterTarget?.bot && afterTarget.bot.trim().length > 0)

    if (storedMap[worktreeId]) {
      delete storedMap[worktreeId]
      await writeStoredTakeovers(storedMap)
    }

    if (options?.refresh !== false) {
      await refreshState({ queryCli: true, broadcast: true })
    }

    const childSuffix =
      returnedChildren > 0 ? `，并同步迁移 ${returnedChildren} 个候选子工作区` : ''
    const parentLabel = parentSelector
      ? `项目父节点（${parentEntry?.displayName ?? resolvedParentId}）`
      : '项目顶级工作区（--no-parent）'

    const message = stillBotOwned
      ? `已将工作区父节点（parentWorktreeId）归还到${parentLabel}${childSuffix}；但因该工作树由 Bot 创建，Orca CLI 无法清除其 botOwner，请在左侧边栏右键该工作树执行「父级与子级 → 移至项目」完成脱离，或合入后删除工作树。`
      : parentSelector
        ? `已将工作区归还到${parentLabel}${childSuffix}。`
        : `已将工作区恢复为${parentLabel}${childSuffix}。`

    return {
      ok: true,
      message,
      returnedChildren,
      cascadedWorktreeIds,
      stillBotOwned
    }
  }

  orca.panels.handle('work.takeover.return', async (input) => {
    const res = await returnSingleTakeover(input.worktreeId, {
      targetParentId: input.targetParentId,
      refresh: true
    })
    return {
      ok: res.ok,
      message: res.message,
      returnedChildren: res.returnedChildren,
      stillBotOwned: res.stillBotOwned
    }
  })

  orca.panels.handle('work.takeover.returnBatch', async (input) => {
    const uniqueIds = Array.from(new Set(input.worktreeIds.filter(Boolean)))
    if (uniqueIds.length === 0) {
      return {
        ok: true,
        returned: 0,
        failed: 0,
        stillBotOwnedCount: 0,
        message: '没有需要批量归还的工作区。'
      }
    }

    const rawWorktrees = await cli.listWorktrees()
    const byIdOrSelector = new Map<string, RawWorktreePsEntry>()
    for (const wt of rawWorktrees) {
      byIdOrSelector.set(wt.worktreeId, wt)
      byIdOrSelector.set(wt.selector, wt)
    }

    // Sort: main worktrees first (--no-parent), then task/* roots, then other child worktrees
    const priorityOf = (id: string): number => {
      const wt = byIdOrSelector.get(id)
      if (wt?.isMainWorktree) return 0
      if (wt?.branch.startsWith('task/')) return 1
      return 2
    }
    const sortedIds = [...uniqueIds].sort((a, b) => priorityOf(a) - priorityOf(b))

    let returned = 0
    let failed = 0
    let stillBotOwnedCount = 0
    const handled = new Set<string>()

    for (const id of sortedIds) {
      const wt = byIdOrSelector.get(id)
      const canonicalId = wt?.worktreeId ?? id
      if (handled.has(canonicalId)) {
        returned += 1
        continue
      }
      try {
        const res = await returnSingleTakeover(id, {
          refresh: false,
          rawWorktrees
        })
        if (res.ok) {
          returned += 1
          if (res.stillBotOwned) {
            stillBotOwnedCount += 1
          }
          handled.add(canonicalId)
          for (const cascadedId of res.cascadedWorktreeIds) {
            handled.add(cascadedId)
          }
        } else {
          failed += 1
        }
      } catch (err) {
        failed += 1
        orca.log(
          `work.takeover.returnBatch failed for ${id}: ${err instanceof Error ? err.message : String(err)}`
        )
      }
    }

    await refreshState({ queryCli: true, broadcast: true })

    const baseMessage =
      failed === 0
        ? `已批量归还 ${returned} 个工作区到原项目（未删除任何本地文件或分支）。`
        : `已归还 ${returned} 个工作区，${failed} 个归还失败（未删除任何本地文件或分支）。`
    const stillBotOwnedNote =
      stillBotOwnedCount > 0
        ? `其中 ${stillBotOwnedCount} 个由 Bot 创建的工作树仍保留 botOwner，请在左侧边栏右键「父级与子级 → 移至项目」完成脱离（或合入后删除工作树）。`
        : ''

    return {
      ok: failed === 0,
      returned,
      failed,
      stillBotOwnedCount,
      message: stillBotOwnedNote ? `${baseMessage}${stillBotOwnedNote}` : baseMessage
    }
  })

  orca.panels.handle('work.takeover.keep', async (input) => {
    const storedMap = await readStoredTakeovers()
    const rawWorktrees = await cli.listWorktrees().catch(() => [] as RawWorktreePsEntry[])
    const target = rawWorktrees.find(
      (w) => w.worktreeId === input.worktreeId || w.selector === input.worktreeId
    )
    const key = target?.worktreeId ?? input.worktreeId
    const existing = storedMap[key]

    storedMap[key] = {
      worktreeId: key,
      selector: existing?.selector ?? target?.selector ?? formatWorktreeSelector(key),
      displayName: existing?.displayName ?? target?.displayName ?? key,
      branch: existing?.branch ?? target?.branch ?? '',
      path: existing?.path ?? target?.path ?? '',
      repoId: existing?.repoId ?? target?.repoId ?? null,
      projectName: existing?.projectName ?? target?.repo ?? 'Project',
      botName: existing?.botName ?? 'Bot',
      botWorktreeId:
        existing?.botWorktreeId ??
        target?.parentWorktreeId ??
        target?.parentSelector?.replace(/^id:/, '') ??
        undefined,
      originParentWorktreeId: existing?.originParentWorktreeId ?? null,
      originParentLabel: existing?.originParentLabel,
      isMainWorktree: existing?.isMainWorktree ?? target?.isMainWorktree ?? false,
      kept: true,
      recordedAt: existing?.recordedAt ?? Date.now()
    }

    await writeStoredTakeovers(storedMap)
    await refreshState({ queryCli: true, broadcast: true })
    return { ok: true }
  })

  orca.panels.handle('work.workspace.open', async (input) => {
    let targetWorkspaceId = input.workspaceId
    const listRes = await orca.host.call('workspace.list').catch(() => null)
    if (listRes) {
      const exact = listRes.workspaces.find((w) => w.id === input.workspaceId)
      if (!exact && input.workspaceId.includes('::')) {
        const pathPart = input.workspaceId.slice(input.workspaceId.indexOf('::') + 2)
        const byPath = listRes.workspaces.find(
          (w) => normalizePath(w.path) === normalizePath(pathPart)
        )
        if (byPath) {
          targetWorkspaceId = byPath.id
        }
      }
    }
    const res = await orca.host.call('workspace.open', { workspaceId: targetWorkspaceId })
    return { opened: Boolean(res.opened) }
  })

  async function queryKnownBotFoldersAndWorktrees(): Promise<{
    rawWorktrees: RawWorktreePsEntry[] | null
    botFolders: string[]
  }> {
    const [wtRes, botsRes] = await Promise.allSettled([cli.listWorktrees(), cli.listBots()])
    const rawWorktrees = wtRes.status === 'fulfilled' ? wtRes.value : null
    const bots = botsRes.status === 'fulfilled' ? botsRes.value : []
    const botFolders = enrichBotsWithHomes(bots, rawWorktrees ?? [])
      .map((b) => b.folderName)
      .filter((f): f is string => Boolean(f))
    return { rawWorktrees, botFolders }
  }

  orca.panels.handle('work.skill.status', async () => {
    const settings = await readSettings(orca)
    const { botFolders } = await queryKnownBotFoldersAndWorktrees()
    return inspectSkills(settings, botFolders)
  })

  orca.panels.handle('work.skill.sync', async (input) => {
    const settings = await readSettings(orca)
    const configured = parseCsv(settings.skillSyncTargets)
    const requested =
      input?.targets && input.targets.length > 0
        ? input.targets
        : configured.length > 0
          ? configured
          : ['agents', 'claude']
    const { rawWorktrees, botFolders } = await queryKnownBotFoldersAndWorktrees()
    const result = skillSync.syncTargets(requested, botFolders)
    const refreshed = await inspectSkills(settings, botFolders)
    const storedMap = await readStoredTakeovers()
    const takeovers = rawWorktrees
      ? discoverTakeoversFromWorktrees(rawWorktrees, storedMap)
      : buildFallbackTakeoversFromStorage(storedMap)
    await updateStatusBar(takeovers)
    orca.panels.post('work.stateChanged', {
      takeovers,
      skillTargets: refreshed.targets,
      activeWorkspaceId: lastActiveWorkspaceId
    })
    return { synced: result.synced, targets: refreshed.targets }
  })

  orca.panels.handle('work.ui.selectTab', async (input) => {
    orca.panels.post('work.selectTab', { tab: input.tab })
    return { ok: true as const, tab: input.tab }
  })

  // Register Commands
  orca.commands.register('work-modes.toggle-sidebar', async () => {
    await orca.host.call('commands.run', { action: 'sidebar.right.toggle' })
    return 'Toggled Orca right sidebar for Work Modes.'
  })

  orca.commands.register('work-modes.list-takeovers', async () => {
    const { takeovers } = await refreshState({ queryCli: true, broadcast: false })
    if (takeovers.length === 0) {
      return 'No active takeover worktrees under any Bot.'
    }
    const active = takeovers.filter((t) => !t.isStale)
    const stale = takeovers.filter((t) => t.isStale)
    const lines: string[] = []
    if (active.length > 0) {
      lines.push(`Active takeovers (${active.length}):`)
      for (const t of active) {
        lines.push(
          `- ${t.displayName} (${t.branch || 'detached'}) | Project: ${t.projectName} | Bot: ${t.botName} | Origin: ${t.originParentLabel}${t.isMainWorktree ? ' [main]' : ''}${t.kept ? ' [kept]' : ''}`
        )
      }
    } else {
      lines.push('Active takeovers (0): none.')
    }
    if (stale.length > 0) {
      lines.push(`Historical / dormant Bot worktrees (${stale.length}):`)
      for (const t of stale) {
        lines.push(
          `- ${t.displayName} (${t.branch || 'detached'}) | Project: ${t.projectName} | Bot: ${t.botName} | Status: ${t.staleReason ?? 'inactive'} | Origin: ${t.originParentLabel}`
        )
      }
    }
    return lines.join('\n')
  })

  orca.commands.register('work-modes.sync-skill', async () => {
    const settings = await readSettings(orca)
    const configured = parseCsv(settings.skillSyncTargets)
    const requested = configured.length > 0 ? configured : ['agents', 'claude']
    const { rawWorktrees, botFolders } = await queryKnownBotFoldersAndWorktrees()
    const { synced } = skillSync.syncTargets(requested, botFolders)
    const refreshed = await inspectSkills(settings, botFolders)
    const storedMap = await readStoredTakeovers()
    const takeovers = rawWorktrees
      ? discoverTakeoversFromWorktrees(rawWorktrees, storedMap)
      : buildFallbackTakeoversFromStorage(storedMap)
    await updateStatusBar(takeovers)
    orca.panels.post('work.stateChanged', {
      takeovers,
      skillTargets: refreshed.targets,
      activeWorkspaceId: lastActiveWorkspaceId
    })
    return synced.map((s) => `${s.label}: ${s.status} (${s.fileCount} files)`).join('\n')
  })

  // Subscribe to Workspace Events
  orca.events.on('workspace.changed', async (payload) => {
    lastActiveWorkspaceId = payload.context?.workspaceId ?? null
    await refreshState({ queryCli: true, broadcast: true })
  })

  orca.events.on('workspace.created', async () => {
    await refreshState({ queryCli: true, broadcast: true })
  })

  orca.events.on('workspace.removed', async () => {
    await refreshState({ queryCli: true, broadcast: true })
  })

  return { refreshState }
}

export default async function activate(orca: OrcaWorkerApi): Promise<void> {
  const controller = createWorker(orca)
  // Initialize status bar from storage without shelling out synchronously during activation
  await controller.refreshState({ queryCli: false, broadcast: false })
}
