import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  Card,
  Code,
  Collapsible,
  derived,
  EmptyState,
  Heading,
  IconButton,
  Input,
  plugin,
  RadioGroup,
  read,
  Row,
  Select,
  Separator,
  set,
  Spinner,
  Stack,
  Switch,
  Tab,
  Tabs,
  Text,
  Textarea,
  type PanelContext,
  type Tone
} from 'orca'
import './protocol'
import { buildWorkCommand, normalizeAgentList } from './command-builder'
import type {
  AgentSummary,
  BootstrapState,
  BotSummary,
  DispatchTarget,
  LaunchPayload,
  MultiLineStrategy,
  ProjectSummary,
  SkillSyncTargetStatus,
  TakeoverRecord,
  WorkMode,
  WorkModesSettings,
  WorkspaceSummary
} from './types'

const activeTab = atom<string>('activeTab', 'launcher', { persist: 'plugin' })
const dismissedInitBannerAtom = atom<boolean>('dismissedInitBanner', false)
const loading = atom<boolean>(true)
const busyAction = atom<string | null>(null)
const loadError = atom<string | null>(null)
const warningsList = atom<string[]>([])

const projectsAtom = atom<ProjectSummary[]>([])
const workspacesAtom = atom<WorkspaceSummary[]>([])
const activeWorkspaceIdAtom = atom<string | null>(null)
const activeTerminalIdAtom = atom<string | null>(null)
const botsAtom = atom<BotSummary[]>([])
const agentsAtom = atom<AgentSummary[]>([])
const takeoversAtom = atom<TakeoverRecord[]>([])
const skillTargetsAtom = atom<SkillSyncTargetStatus[]>([])
const settingsAtom = atom<WorkModesSettings>({
  defaultBot: '',
  defaultMultiAgents: 'claude,codex',
  multiLineStrategy: 'temp-branch',
  autoRemoveCandidateWorktrees: true,
  skillSyncTargets: 'agents,claude'
})

// Launch form atoms
const modeAtom = atom<WorkMode>('mode', 'op', { persist: 'plugin' })
const selectedProjectIdAtom = atom<string>('')
const multiLineAtom = atom<boolean>('multiLine', false, { persist: 'plugin' })
const multiAgentsInputAtom = atom<string>('claude,codex')
const usePoolAtom = atom<boolean>(false)
const takeoverTargetAtom = atom<string>('new')
const dispatchTargetAtom = atom<DispatchTarget>('dispatchTarget', 'bot', { persist: 'plugin' })
const selectedBotAtom = atom<string>('')
const requirementAtom = atom<string>('')

const feedbackAtom = atom<{ tone: Tone; text: string; relatedWorktreeIds?: string[] } | null>(
  'feedback',
  null
)

const selectedProjectAtom = derived<ProjectSummary | null>(() => {
  const id = read(selectedProjectIdAtom)
  return read(projectsAtom).find((p) => p.id === id) ?? null
})

export function isWorkspaceInBotContext(
  activeWorkspaceId: string | null,
  bots: readonly BotSummary[],
  workspaces: readonly WorkspaceSummary[],
  takeovers: readonly TakeoverRecord[]
): string | null {
  if (!activeWorkspaceId) return null

  const matchedBot = bots.find((b) => b.worktreeId === activeWorkspaceId)
  if (matchedBot) return matchedBot.name

  const matchedWs = workspaces.find((w) => w.id === activeWorkspaceId && w.kind === 'folder')
  if (matchedWs) {
    const normalizedPath = matchedWs.path.replace(/\\/g, '/').toLowerCase()
    if (normalizedPath.includes('/.orca/bots/')) {
      return matchedWs.name || 'Bot'
    }
  }

  const matchedTakeover = takeovers.find((t) => t.worktreeId === activeWorkspaceId)
  if (matchedTakeover) return matchedTakeover.botName || 'Bot'

  return null
}

const focusedBotAtom = derived<string | null>(() =>
  isWorkspaceInBotContext(
    read(activeWorkspaceIdAtom),
    read(botsAtom),
    read(workspacesAtom),
    read(takeoversAtom)
  )
)

const isFocusedInBotAtom = derived<boolean>(() => read(focusedBotAtom) !== null)

function resolveConfiguredGlobalTargets(raw: string): Set<string> {
  const tokens = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const effective = tokens.length > 0 ? tokens : ['agents', 'claude']
  const expanded = new Set<string>()
  for (const token of effective) {
    if (token === 'all-global') {
      expanded.add('agents')
      expanded.add('claude')
    } else {
      expanded.add(token)
    }
  }
  return expanded
}

function computeAllSyncTargets(targets: readonly SkillSyncTargetStatus[]): string[] {
  const customDestTargets = targets
    .filter((t) => t.id.startsWith('dest:'))
    .map((t) => t.id)
  return ['all-global', 'all-bots', ...customDestTargets]
}

const pendingGlobalSkillsAtom = derived<SkillSyncTargetStatus[]>(() => {
  const configured = resolveConfiguredGlobalTargets(read(settingsAtom).skillSyncTargets)
  return read(skillTargetsAtom).filter(
    (target) => configured.has(target.id) && target.status !== 'installed'
  )
})

const existingWorktreesForProjectAtom = derived<WorkspaceSummary[]>(() => {
  const project = read(selectedProjectAtom)
  if (!project) return []
  return read(workspacesAtom).filter(
    (w) => w.projectId === project.id && w.kind === 'worktree' && !w.isMainWorktree
  )
})

const launchPayloadAtom = derived<LaunchPayload>(() => {
  const mode = read(modeAtom)
  const project = read(selectedProjectAtom)
  const multiLine = mode !== 'quick' && read(multiLineAtom)
  const agents = multiLine ? normalizeAgentList(read(multiAgentsInputAtom)) : []
  const strategy: MultiLineStrategy = read(usePoolAtom) ? 'pool' : 'temp-branch'
  const rawTakeoverTarget = read(takeoverTargetAtom)
  const isMaster = mode === 'take' && rawTakeoverTarget === 'master'
  const isExisting =
    mode === 'take' &&
    rawTakeoverTarget !== 'new' &&
    rawTakeoverTarget !== 'master' &&
    rawTakeoverTarget.length > 0
  const existingWt = isExisting
    ? read(existingWorktreesForProjectAtom).find((w) => w.id === rawTakeoverTarget) ?? null
    : null

  return {
    mode,
    requirement: read(requirementAtom),
    projectId: mode === 'quick' ? null : (project?.id ?? null),
    projectName: mode === 'quick' ? null : (project?.name ?? null),
    multiLine,
    agents,
    strategy,
    takeoverTarget: isMaster ? 'master' : isExisting ? 'existing' : 'new',
    existingWorktreeId: isExisting ? (existingWt?.id ?? rawTakeoverTarget) : null,
    existingWorktreeLabel: isExisting ? (existingWt?.branch || existingWt?.name || rawTakeoverTarget) : null,
    botName: read(dispatchTargetAtom) === 'bot' ? (read(selectedBotAtom) || null) : null,
    dispatchTarget: read(dispatchTargetAtom),
    localCoordinator: mode === 'op' && read(dispatchTargetAtom) === 'active-terminal'
  }
})

const commandPreviewAtom = derived<string>(() => buildWorkCommand(read(launchPayloadAtom)))

function clearStaleFeedbackIfGone(nextTakeovers: readonly TakeoverRecord[]): void {
  const current = read(feedbackAtom)
  if (!current?.relatedWorktreeIds || current.relatedWorktreeIds.length === 0) return
  const activeIds = new Set<string>()
  for (const item of nextTakeovers) {
    activeIds.add(item.worktreeId)
    if (item.selector) activeIds.add(item.selector)
  }
  const stillPresent = current.relatedWorktreeIds.some((id) => activeIds.has(id))
  if (!stillPresent) {
    set(feedbackAtom, null)
  }
}

function applyBootstrap(state: BootstrapState): void {
  set(projectsAtom, state.projects)
  set(workspacesAtom, state.workspaces)
  set(activeWorkspaceIdAtom, state.activeWorkspaceId)
  set(activeTerminalIdAtom, state.activeTerminalId)
  set(botsAtom, state.bots)
  set(agentsAtom, state.agents)
  set(takeoversAtom, state.takeovers)
  clearStaleFeedbackIfGone(state.takeovers)
  set(skillTargetsAtom, state.skillTargets)
  set(settingsAtom, state.settings)
  set(warningsList, state.warnings)

  const focusedBot = isWorkspaceInBotContext(
    state.activeWorkspaceId,
    state.bots,
    state.workspaces,
    state.takeovers
  )
  const inBot = focusedBot !== null
  if (inBot && read(modeAtom) === 'op') {
    set(modeAtom, 'take')
    set(takeoverTargetAtom, 'new')
  }

  if (!read(selectedProjectIdAtom) && state.projects.length > 0) {
    const activeWs = state.workspaces.find((w) => w.id === state.activeWorkspaceId)
    const preferredProject =
      state.projects.find((p) => p.id === activeWs?.projectId) ??
      state.projects.find((p) => p.kind === 'git') ??
      state.projects[0]
    if (preferredProject) {
      set(selectedProjectIdAtom, preferredProject.id)
    }
  }

  if (!read(selectedBotAtom)) {
    const matchedFocused = focusedBot
      ? state.bots.find(
          (b) => b.name.toLowerCase() === focusedBot.toLowerCase() || b.id === focusedBot
        )
      : undefined
    const defaultBot = state.settings.defaultBot.trim()
    const matchedDefault = defaultBot
      ? state.bots.find((b) => b.name === defaultBot || b.id === defaultBot)
      : undefined
    const fallbackBot = state.bots.find((b) => !b.paused) ?? state.bots[0]
    if (matchedFocused) {
      set(selectedBotAtom, matchedFocused.name)
    } else if (matchedDefault) {
      set(selectedBotAtom, matchedDefault.name)
    } else if (defaultBot) {
      set(selectedBotAtom, defaultBot)
    } else if (fallbackBot) {
      set(selectedBotAtom, fallbackBot.name)
    }
  }

  if (state.settings.defaultMultiAgents) {
    set(multiAgentsInputAtom, state.settings.defaultMultiAgents)
  }
  set(usePoolAtom, state.settings.multiLineStrategy === 'pool')
}

async function refreshBootstrap(options?: { clearFeedback?: boolean }): Promise<void> {
  if (options?.clearFeedback === true) {
    set(feedbackAtom, null)
  }
  set(loading, true)
  set(loadError, null)
  try {
    const state = await plugin.request('work.bootstrap', {})
    applyBootstrap(state)
  } catch (err) {
    set(loadError, err instanceof Error ? err.message : String(err))
  } finally {
    set(loading, false)
  }
}

async function handleLaunch(): Promise<void> {
  set(busyAction, 'launch')
  set(feedbackAtom, null)
  try {
    const res = await plugin.request('work.launch', read(launchPayloadAtom))
    set(feedbackAtom, {
      tone: res.ok ? 'success' : 'warning',
      text: res.message
    })
    if (res.ok) {
      set(requirementAtom, '')
    }
  } catch (err) {
    set(feedbackAtom, {
      tone: 'danger',
      text: `启动失败：${err instanceof Error ? err.message : String(err)}`
    })
  } finally {
    set(busyAction, null)
  }
}

async function handleReturnTakeover(worktreeId: string): Promise<void> {
  set(busyAction, `return:${worktreeId}`)
  set(feedbackAtom, null)
  try {
    const res = await plugin.request('work.takeover.return', { worktreeId })
    set(feedbackAtom, {
      tone: res.ok ? (res.stillBotOwned ? 'warning' : 'success') : 'warning',
      text: res.message,
      ...(res.stillBotOwned ? { relatedWorktreeIds: [worktreeId] } : {})
    })
    if (res.ok) {
      await refreshBootstrap()
    }
  } catch (err) {
    set(feedbackAtom, {
      tone: 'danger',
      text: `归还失败：${err instanceof Error ? err.message : String(err)}`
    })
  } finally {
    set(busyAction, null)
  }
}

async function handleReturnBatch(worktreeIds: string[]): Promise<void> {
  if (worktreeIds.length === 0) return
  set(busyAction, 'return-batch')
  set(feedbackAtom, null)
  try {
    const res = await plugin.request('work.takeover.returnBatch', { worktreeIds })
    set(feedbackAtom, {
      tone: res.ok ? ((res.stillBotOwnedCount ?? 0) > 0 ? 'warning' : 'success') : 'warning',
      text: res.message,
      ...((res.stillBotOwnedCount ?? 0) > 0 ? { relatedWorktreeIds: [...worktreeIds] } : {})
    })
    if (res.returned > 0) {
      await refreshBootstrap()
    }
  } catch (err) {
    set(feedbackAtom, {
      tone: 'danger',
      text: `批量归还失败：${err instanceof Error ? err.message : String(err)}`
    })
  } finally {
    set(busyAction, null)
  }
}

async function handleKeepTakeover(worktreeId: string): Promise<void> {
  set(busyAction, `keep:${worktreeId}`)
  set(feedbackAtom, null)
  try {
    await plugin.request('work.takeover.keep', { worktreeId })
    set(feedbackAtom, {
      tone: 'neutral',
      text: '已标记为保留在 Bot 下，后续仍可随时归还。',
      relatedWorktreeIds: [worktreeId]
    })
    await refreshBootstrap()
  } catch (err) {
    set(feedbackAtom, {
      tone: 'danger',
      text: `操作失败：${err instanceof Error ? err.message : String(err)}`
    })
  } finally {
    set(busyAction, null)
  }
}

async function handleOpenWorkspace(workspaceId: string): Promise<void> {
  set(busyAction, `open:${workspaceId}`)
  try {
    await plugin.request('work.workspace.open', { workspaceId })
  } catch (err) {
    set(feedbackAtom, {
      tone: 'danger',
      text: `打开工作区失败：${err instanceof Error ? err.message : String(err)}`
    })
  } finally {
    set(busyAction, null)
  }
}

async function handleSyncSkills(actionKey: string, targets?: string[]): Promise<void> {
  set(busyAction, actionKey)
  set(feedbackAtom, null)
  try {
    const res = await plugin.request('work.skill.sync', targets ? { targets } : {})
    if (res.targets && res.targets.length > 0) {
      set(skillTargetsAtom, res.targets)
    } else {
      const syncedById = new Map(res.synced.map((item) => [item.id, item]))
      const current = read(skillTargetsAtom)
      if (current.length > 0) {
        const merged = current.map((item) => syncedById.get(item.id) ?? item)
        for (const item of res.synced) {
          if (!merged.some((existing) => existing.id === item.id)) {
            merged.push(item)
          }
        }
        set(skillTargetsAtom, merged)
      } else {
        set(skillTargetsAtom, res.synced)
      }
    }
    set(feedbackAtom, {
      tone: 'success',
      text: `已同步 5 个 /work* 技能到 ${res.synced.length} 个目标根目录。`
    })
  } catch (err) {
    set(feedbackAtom, {
      tone: 'danger',
      text: `同步失败：${err instanceof Error ? err.message : String(err)}`
    })
  } finally {
    set(busyAction, null)
  }
}

function skillTone(status: SkillSyncTargetStatus['status']): Tone {
  if (status === 'installed') return 'success'
  if (status === 'outdated') return 'warning'
  return 'neutral'
}

function skillStatusLabel(status: SkillSyncTargetStatus['status']): string {
  if (status === 'installed') return '已同步'
  if (status === 'outdated') return '待更新'
  return '未安装'
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    plugin.on('work.stateChanged', (payload) => {
      set(takeoversAtom, payload.takeovers)
      clearStaleFeedbackIfGone(payload.takeovers)
      if (payload.skillTargets.length > 0) {
        set(skillTargetsAtom, payload.skillTargets)
      }
      set(activeWorkspaceIdAtom, payload.activeWorkspaceId)
      const focusedBot = isWorkspaceInBotContext(
        payload.activeWorkspaceId,
        read(botsAtom),
        read(workspacesAtom),
        payload.takeovers
      )
      if (focusedBot !== null && read(modeAtom) === 'op') {
        set(modeAtom, 'take')
        set(takeoverTargetAtom, 'new')
      }
    }),
    plugin.on('work.selectTab', ({ tab }) => {
      set(activeTab, tab)
    })
  )
  void refreshBootstrap()
}

const WORK_COMMAND_CHEATSHEET = [
  '/work quick <任务>                                  # 快捷直办（Bot 工作区）/ 交互向导',
  '/work-op [@Bot] [项目] <需求> [--multi] [--local]   # 操作员（不写 @Bot 默认当前会话协调）',
  '/work-take [@Bot] [项目] <需求> [--existing|--master] # 移交（暂挂 Bot 下，可归还）',
  '/work-multi [@Bot] [项目] <需求> [--agents a,b]     # 多线开发（不写 @Bot 默认当前会话协调）',
  '/work-return [工作区]                               # 归还移交工作区到原项目',
  '/work status                                        # 查看移交与多线状态'
].join('\n')

function LauncherTab() {
  const mode = read(modeAtom)
  const projects = read(projectsAtom)
  const selectedProject = read(selectedProjectAtom)
  const multiLine = read(multiLineAtom)
  const agents = read(agentsAtom)
  const bots = read(botsAtom)
  const dispatchTarget = read(dispatchTargetAtom)
  const selectedBot = read(selectedBotAtom)
  const requirement = read(requirementAtom)
  const busy = read(busyAction)
  const preview = read(commandPreviewAtom)
  const existingWts = read(existingWorktreesForProjectAtom)
  const rawTakeoverTarget = read(takeoverTargetAtom)
  const isFocusedInBot = read(isFocusedInBotAtom)

  const projectOptions = projects.map((p) => ({
    value: p.id,
    label: `[${p.kind === 'git' ? 'Git' : 'Folder'}] ${p.name}`
  }))
  const projectValue = projectOptions.some((o) => o.value === selectedProject?.id)
    ? selectedProject?.id
    : undefined

  const botOptions = bots.map((b) => ({
    value: b.name,
    label: b.paused ? `${b.name} (${b.agent} · paused)` : `${b.name} (${b.agent})`
  }))
  const botValue = botOptions.some((o) => o.value === selectedBot) ? selectedBot : undefined

  const selectedAgents = normalizeAgentList(read(multiAgentsInputAtom))

  const takeoverOptions = [
    { value: 'new', label: '新建 task/<slug> 任务工作区（推荐 · 项目主入口留在项目区）' },
    { value: 'master', label: '移交项目主工作区（整棵项目暂移入 Bot 下，完成后可一键归还）' },
    ...existingWts.map((w) => ({
      value: w.id,
      label: `接管已有工作区：${w.name} (${w.branch ?? 'detached'})`
    }))
  ]
  const takeoverValue = takeoverOptions.some((o) => o.value === rawTakeoverTarget)
    ? rawTakeoverTarget
    : 'new'

  const isFolderBlocked =
    mode !== 'quick' &&
    selectedProject?.kind === 'folder' &&
    (mode === 'take' || multiLine)

  const missingProject = mode !== 'quick' && !selectedProject
  const missingBot = dispatchTarget === 'bot' && !selectedBot.trim()
  const missingRequirement = requirement.trim().length === 0
  const canLaunch =
    !busy &&
    !isFolderBlocked &&
    !(isFocusedInBot && mode === 'op') &&
    !missingProject &&
    !missingBot &&
    !missingRequirement

  return (
    <Stack gap="sm">
      <RadioGroup
        label="工作模式"
        value={mode}
        onChange={(value) => {
          if (isFocusedInBot && value === 'op') return
          set(modeAtom, value as WorkMode)
          set(takeoverTargetAtom, 'new')
        }}
        options={[
          {
            value: 'quick',
            label: '快捷直办 (Quick)',
            description: '在 Bot 自身工作区处理文档、调研或非代码任务'
          },
          {
            value: 'op',
            label: '操作员 (Operator)',
            disabled: isFocusedInBot,
            description: isFocusedInBot
              ? '当前在 Bot 视图下已禁用（Bot 新建工作树会固定归属 Bot）；请切换到项目工作区使用，或改用「移交 / 快捷直办」'
              : '代码工作区留在项目侧栏树下，可由当前会话直接协调或交由 Bot 编排'
          },
          {
            value: 'take',
            label: '移交 (Takeover)',
            description: '任务工作区暂挂 Bot 下，完成后可一键归还项目'
          }
        ]}
      />

      {mode !== 'quick' ? (
        <Stack gap="sm">
          <Select
            label="目标项目"
            placeholder={projects.length === 0 ? '未检测到已注册项目' : '选择一个项目'}
            value={projectValue}
            disabled={projects.length === 0}
            options={projectOptions}
            onChange={(val) => {
              set(selectedProjectIdAtom, val)
              set(takeoverTargetAtom, 'new')
            }}
          />

          {selectedProject?.kind === 'folder' ? (
            <Callout tone="warning" title="普通文件夹工作区限制" icon="warning">
              <Text size="xs">
                {isFocusedInBot
                  ? 'Folder 项目不能执行 git worktree 或 --parent-worktree 移交。可使用快捷直办，或切换到项目工作区后使用操作员模式协作，或在确认后手动 git init。'
                  : 'Folder 项目不能执行 git worktree 或 --parent-worktree 移交。可使用快捷直办或操作员模式直接协作，或在确认后手动 git init。'}
              </Text>
            </Callout>
          ) : null}

          <Switch
            label="启用多线开发 (--multi)"
            checked={multiLine}
            onChange={(checked) => set(multiLineAtom, checked)}
          />

          {multiLine ? (
            <Box padding="sm" border radius="md" background="muted" gap="xs">
              <Input
                label="多线 Agent 列表"
                value={read(multiAgentsInputAtom)}
                placeholder="claude,codex"
                onChange={(val) => set(multiAgentsInputAtom, val)}
              />
              {agents.length > 0 ? (
                <Row gap="xs" wrap>
                  {agents.map((agent) => {
                    const agentIdLower = agent.id.toLowerCase()
                    const selected = selectedAgents.includes(agentIdLower)
                    return (
                      <Button
                        key={agent.id}
                        size="sm"
                        variant={selected ? 'solid' : 'outline'}
                        tone={selected ? 'accent' : 'neutral'}
                        icon={selected ? 'check' : 'add'}
                        onPress={() => {
                          const next = selected
                            ? selectedAgents.filter((id) => id !== agentIdLower).join(',')
                            : normalizeAgentList([...selectedAgents, agent.id]).join(',')
                          set(multiAgentsInputAtom, next)
                        }}
                      >
                        {agent.id}
                      </Button>
                    )
                  })}
                </Row>
              ) : null}
              <Switch
                label="使用长期缓冲池 (--pool)"
                checked={read(usePoolAtom)}
                onChange={(checked) => set(usePoolAtom, checked)}
              />
            </Box>
          ) : null}

          {mode === 'take' ? (
            <Stack gap="xs">
              <Select
                label="移交目标"
                value={takeoverValue}
                options={takeoverOptions}
                onChange={(val) => set(takeoverTargetAtom, val)}
              />
              {takeoverValue === 'master' ? (
                <Callout tone="warning" icon="warning" title="整棵项目主工作区移交说明">
                  <Text size="xs">
                    要求项目主工作区 Git 工作树干净（无未提交改动）；移交后整棵项目会暂时从项目侧栏移入 Bot 树下，完成后可在「移交」页签一键归还。
                  </Text>
                </Callout>
              ) : (
                <Text muted size="xs">
                  默认新建独立任务分支 task/&lt;slug&gt;，不影响项目主工作区；也可按需移交项目主工作区或接管已有工作区。
                </Text>
              )}
            </Stack>
          ) : null}
        </Stack>
      ) : null}

      <Separator />

      <RadioGroup
        label="派发方式"
        orientation="horizontal"
        value={dispatchTarget}
        onChange={(value) => set(dispatchTargetAtom, value as DispatchTarget)}
        options={[
          { value: 'bot', label: '派发给 Bot (handoff)' },
          {
            value: 'active-terminal',
            label: mode === 'op' ? '当前会话本地协调 (--local)' : '注入 /work 到当前终端'
          }
        ]}
      />

      {dispatchTarget === 'bot' ? (
        <Select
          label="目标 Bot"
          placeholder={bots.length === 0 ? '未检测到 Bot' : '选择负责执行的 Bot'}
          value={botValue}
          disabled={bots.length === 0}
          options={botOptions}
          onChange={(val) => set(selectedBotAtom, val)}
        />
      ) : (
        <Text muted size="xs">
          {mode === 'op'
            ? `无需 Bot，直接注入 --local 到当前终端由项目会话协调：${read(activeTerminalIdAtom) ?? '未检测到聚焦终端'}`
            : `当前终端：${read(activeTerminalIdAtom) ?? '未检测到聚焦终端'}`}
        </Text>
      )}

      <Textarea
        label="任务需求"
        rows={3}
        value={requirement}
        placeholder="输入要完成的需求、修复或调研目标..."
        onChange={(val) => set(requirementAtom, val)}
      />

      <Stack gap="xs">
        <Text size="xs" muted>
          命令预览
        </Text>
        <Code block>{preview}</Code>
      </Stack>

      <Row justify="between" align="center">
        <Button
          tone="accent"
          icon="rocket"
          disabled={!canLaunch}
          onPress={handleLaunch}
        >
          {busy === 'launch' ? '启动中...' : '启动工作模式'}
        </Button>
      </Row>
    </Stack>
  )
}

function TakeoversTab() {
  const takeovers = read(takeoversAtom)
  const busy = read(busyAction)
  const activeTakeovers = takeovers.filter((t) => !t.isStale)
  const staleTakeovers = takeovers.filter((t) => t.isStale)

  if (activeTakeovers.length === 0 && staleTakeovers.length === 0) {
    return (
      <EmptyState
        icon="branch"
        title="暂无进行中的移交工作区"
        description="通过 /work take 或移交模式挂到 Bot 下的工作区会自动出现在这里，支持一键归还到原项目。"
      />
    )
  }

  return (
    <Stack gap="sm">
      {activeTakeovers.length === 0 && staleTakeovers.length > 0 ? (
        <Callout tone="neutral" icon="info" title="当前无活跃移交工作区">
          <Text size="xs">
            当前没有活跃的 Bot 移交工作区，下方仅保留历史或已在侧栏休眠的 Bot 工作树。
          </Text>
        </Callout>
      ) : null}

      {activeTakeovers.map((item) => (
        <Card
          key={item.worktreeId}
          title={item.displayName}
          description={`${item.projectName} · ${item.branch || 'detached'}`}
        >
          <Stack gap="xs">
            <Row gap="xs" wrap>
              <Badge tone="accent">Bot: {item.botName}</Badge>
              {item.isMainWorktree ? <Badge tone="warning">主工作区</Badge> : null}
              {item.botOwnerLocked ? (
                <Badge tone="warning">Bot 创建锁定</Badge>
              ) : (
                <Badge tone={item.kept ? 'neutral' : 'warning'}>
                  {item.kept ? '已保留' : '待归还'}
                </Badge>
              )}
              {item.botOwnerLocked && item.kept ? <Badge tone="neutral">已保留</Badge> : null}
              <Badge tone="neutral">
                {item.source === 'tracked' ? '已记录' : '自动发现'}
              </Badge>
            </Row>
            <Text size="xs" muted>
              原归属：{item.originParentLabel}
            </Text>
            {item.childWorktreeIds.length > 0 ? (
              <Text size="xs" muted>
                关联子工作区：{item.childWorktreeIds.length} 个（归还时自动处理）
              </Text>
            ) : null}
            {item.botOwnerLocked ? (
              <Text size="xs" muted>
                父节点已归属项目，但因由 Bot 创建仍留在 Bot 侧栏；请在左侧边栏右键「父级与子级 → 移至项目」脱离，或合入后删除工作树。
              </Text>
            ) : null}
            <Row gap="xs" wrap>
              <Button
                size="sm"
                tone="accent"
                icon="upload"
                disabled={busy !== null}
                onPress={() => handleReturnTakeover(item.worktreeId)}
              >
                归还到项目
              </Button>
              <Button
                size="sm"
                variant="outline"
                icon="folder"
                disabled={busy !== null}
                onPress={() => handleOpenWorkspace(item.worktreeId)}
              >
                打开
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy !== null || item.kept}
                onPress={() => handleKeepTakeover(item.worktreeId)}
              >
                保留在 Bot 下
              </Button>
            </Row>
          </Stack>
        </Card>
      ))}

      {staleTakeovers.length > 0 ? (
        <Collapsible title={`历史 / 休眠工作树 (${staleTakeovers.length} 个)`} defaultOpen={false}>
          <Stack gap="xs">
            <Text size="xs" muted>
              这些工作树关联的 PR 已合并或已在侧栏休眠，归还操作只恢复项目归属，绝不删除任何本地文件或分支。
            </Text>
            <Row justify="start">
              <Button
                size="sm"
                variant="outline"
                tone="accent"
                icon="upload"
                disabled={busy !== null}
                onPress={() => handleReturnBatch(staleTakeovers.map((s) => s.worktreeId))}
              >
                {busy === 'return-batch' ? '归还中...' : '一键全部归还到项目'}
              </Button>
            </Row>
            {staleTakeovers.map((item) => (
              <Row key={item.worktreeId} justify="between" align="center" gap="xs">
                <Stack gap="none">
                  <Text size="sm" weight="medium">
                    {item.displayName}
                  </Text>
                  <Text size="xs" muted>
                    {item.projectName} · {item.staleReason ?? '非活跃'}
                  </Text>
                </Stack>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy !== null}
                  onPress={() => handleReturnTakeover(item.worktreeId)}
                >
                  归还
                </Button>
              </Row>
            ))}
          </Stack>
        </Collapsible>
      ) : null}
    </Stack>
  )
}

function SkillTab() {
  const targets = read(skillTargetsAtom)
  const busy = read(busyAction)
  const allSyncTargets = computeAllSyncTargets(targets)

  return (
    <Stack gap="sm">
      <Card
        title="内置 /work* 技能套件同步（5 技能）"
        description="将 work、work-op、work-take、work-multi、work-return 共 5 个技能目录同步到目标技能根目录，绝不修改同级其他技能。默认仅同步全局目标（agents,claude），也可按需同步全部（含 Bot）或单独同步指定目录。"
      >
        <Stack gap="xs">
          {targets.length === 0 ? (
            <Text size="xs" muted>
              未检测到可同步的技能目录。
            </Text>
          ) : (
            targets.map((target) => (
              <Row key={target.id} justify="between" align="center" gap="xs">
                <Stack gap="none">
                  <Text size="sm" weight="medium">
                    {target.label}
                  </Text>
                  <Text size="xs" muted>
                    {target.status === 'installed'
                      ? `已安装 5 技能（${target.fileCount} 个文件）`
                      : target.fileCount > 0
                        ? `已检测到 ${target.fileCount} 个文件（需更新为 5 技能套件）`
                        : '尚未同步'}
                  </Text>
                </Stack>
                <Row gap="xs" align="center">
                  <Badge tone={skillTone(target.status)}>
                    {skillStatusLabel(target.status)}
                  </Badge>
                  {target.status !== 'installed' ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy !== null}
                      onPress={() => handleSyncSkills(`sync:${target.id}`, [target.id])}
                    >
                      {busy === `sync:${target.id}` ? '同步中...' : '同步'}
                    </Button>
                  ) : null}
                </Row>
              </Row>
            ))
          )}
          <Row justify="start" gap="xs" wrap>
            <Button
              tone="accent"
              icon="download"
              disabled={busy !== null}
              onPress={() => handleSyncSkills('sync-global')}
            >
              {busy === 'sync-global' ? '同步中...' : '同步全局目标'}
            </Button>
            <Button
              variant="outline"
              icon="download"
              disabled={busy !== null}
              onPress={() => handleSyncSkills('sync-all', allSyncTargets)}
            >
              {busy === 'sync-all' ? '同步中...' : '同步全部（含 Bot）'}
            </Button>
          </Row>
        </Stack>
      </Card>

      <Card title="/work* 快捷命令速查">
        <Code block>{WORK_COMMAND_CHEATSHEET}</Code>
      </Card>
    </Stack>
  )
}

export default function WorkModesPanel() {
  const isLoading = read(loading)
  const err = read(loadError)
  const takeovers = read(takeoversAtom)
  const activeTakeovers = takeovers.filter((t) => !t.isStale)
  const feedback = read(feedbackAtom)
  const warnings = read(warningsList)
  const tab = read(activeTab)
  const busy = read(busyAction)
  const dismissedInitBanner = read(dismissedInitBannerAtom)
  const pendingGlobalSkills = read(pendingGlobalSkillsAtom)
  const allGlobalAndBotsTargets = computeAllSyncTargets(read(skillTargetsAtom))
  const showInitBanner = !isLoading && !dismissedInitBanner && pendingGlobalSkills.length > 0
  const hasMissing = pendingGlobalSkills.some((t) => t.status === 'missing')

  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Row gap="xs" align="center">
          <Heading level={2}>Work Modes</Heading>
          <Badge tone={activeTakeovers.length > 0 ? 'warning' : 'neutral'}>
            {activeTakeovers.length > 0 ? `${activeTakeovers.length} 移交中` : '0 移交'}
          </Badge>
        </Row>
        <IconButton
          icon="refresh"
          label="刷新状态"
          variant="ghost"
          size="sm"
          disabled={isLoading}
          onPress={() => refreshBootstrap({ clearFeedback: true })}
        />
      </Row>

      {err ? (
        <Callout tone="danger" title="加载失败" icon="error">
          <Text size="xs">{err}</Text>
        </Callout>
      ) : null}

      {feedback ? (
        <Row justify="between" align="center" gap="xs">
          <Text tone={feedback.tone} size="sm">
            {feedback.text}
          </Text>
          <IconButton
            icon="close"
            label="关闭提示"
            variant="ghost"
            size="sm"
            onPress={() => set(feedbackAtom, null)}
          />
        </Row>
      ) : null}

      {warnings.length > 0 ? (
        <Callout tone="warning" title="部分上下文不可用" icon="warning">
          <Text size="xs">{warnings[0]}</Text>
        </Callout>
      ) : null}

      {showInitBanner ? (
        <Callout
          tone={hasMissing ? 'accent' : 'warning'}
          icon={hasMissing ? 'rocket' : 'download'}
          title={
            hasMissing
              ? '首次使用初始化：同步内置 /work* 技能套件'
              : '检测到内置 /work* 技能套件有更新'
          }
        >
          <Stack gap="xs">
            <Text size="xs">
              同步 5 个内置快捷技能（/work、/work-op、/work-take、/work-multi、/work-return）到全局技能根目录（~/.agents/skills、~/.claude/skills），不影响同级其他技能；同步后输入 /work 即可在菜单中补全全部 5 个命令。
            </Text>
            <Row gap="xs" wrap>
              <Button
                size="sm"
                tone="accent"
                icon="download"
                disabled={busy !== null}
                onPress={() => handleSyncSkills('sync-init')}
              >
                {busy === 'sync-init'
                  ? '同步中...'
                  : hasMissing
                    ? '一键初始化（同步全局 5 技能）'
                    : '一键更新全局 5 技能'}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy !== null}
                onPress={() => handleSyncSkills('sync-init-all', allGlobalAndBotsTargets)}
              >
                {busy === 'sync-init-all' ? '同步中...' : '全部同步（含 Bot）'}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy !== null}
                onPress={() => set(dismissedInitBannerAtom, true)}
              >
                稍后
              </Button>
            </Row>
          </Stack>
        </Callout>
      ) : null}

      {isLoading ? (
        <Spinner label="正在加载 Work Modes..." />
      ) : (
        <Tabs
          label="Work Modes 视图"
          value={tab}
          onChange={(nextTab) => set(activeTab, nextTab)}
        >
          <Tab value="launcher" label="启动" icon="rocket">
            <LauncherTab />
          </Tab>
          <Tab value="takeovers" label="移交" icon="branch">
            <TakeoversTab />
          </Tab>
          <Tab value="skill" label="技能" icon="book">
            <SkillTab />
          </Tab>
        </Tabs>
      )}
    </Stack>
  )
}
