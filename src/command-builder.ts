import type { LaunchPayload, PreparedWorktreeInfo, ProjectSummary, WorkspaceSummary } from './types'

function quoteArg(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) return '""'
  if (/^[a-zA-Z0-9._:/-]+$/.test(trimmed)) return trimmed
  return `"${trimmed.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

function stableShortHash(input: string): string {
  let hash = 2166136261
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36).padStart(6, '0').slice(0, 6)
}

/**
 * Turn an arbitrary ASCII or Unicode task description into a safe Git branch slug.
 */
export function slugifyTask(text: string): string {
  const normalized = text.normalize('NFKD').trim()
  if (!normalized) return 'task'

  const ascii = normalized
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42)
    .replace(/-+$/g, '')

  if (ascii.length >= 3) {
    return ascii
  }

  const suffix = stableShortHash(normalized)
  return ascii ? `${ascii}-${suffix}` : `task-${suffix}`
}

export function normalizeAgentList(agents?: readonly string[] | string | null): string[] {
  const raw = Array.isArray(agents)
    ? agents
    : typeof agents === 'string'
      ? agents.split(',')
      : []
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of raw) {
    const clean = item.trim().toLowerCase()
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    result.push(clean)
  }
  return result
}

/**
 * Produce the canonical `/work ...` command string for display or terminal injection.
 */
export function buildWorkCommand(input: LaunchPayload): string {
  const parts: string[] = ['/work', input.mode]
  const requirement = input.requirement.trim()

  if (input.mode === 'quick') {
    if (requirement) {
      parts.push(quoteArg(requirement))
    }
    return parts.join(' ')
  }

  const projectToken = (input.projectName ?? input.projectId ?? '').trim()
  if (projectToken) {
    parts.push(quoteArg(projectToken))
  }

  if (requirement) {
    parts.push(quoteArg(requirement))
  }

  if (input.multiLine) {
    parts.push('--multi')
    const agents = normalizeAgentList(input.agents)
    if (agents.length > 0) {
      parts.push('--agents', agents.join(','))
    }
    if (input.strategy === 'pool') {
      parts.push('--pool')
    }
  }

  if (input.mode === 'op' && input.localCoordinator === true) {
    parts.push('--local')
  }

  if (input.mode === 'take' && input.takeoverTarget === 'master') {
    parts.push('--master')
  } else if (input.mode === 'take' && input.takeoverTarget === 'existing') {
    parts.push('--existing')
    const existingToken = (input.existingWorktreeLabel ?? input.existingWorktreeId ?? '').trim()
    if (existingToken) {
      parts.push(quoteArg(existingToken))
    }
  }

  return parts.join(' ')
}

export type HandoffContext = LaunchPayload & {
  project?: ProjectSummary | null
  sourceWorkspace?: WorkspaceSummary | null
  masterWorkspace?: WorkspaceSummary | null
  existingWorkspace?: WorkspaceSummary | null
  baseSha?: string | null
  preparedTaskWorktree?: PreparedWorktreeInfo | null
  preparedCandidates?: PreparedWorktreeInfo[]
}

/**
 * Build the structured Markdown handoff body sent to a Bot via `orca orchestration send`.
 */
export function buildHandoffBody(input: HandoffContext): string {
  const command = buildWorkCommand(input)
  const slug = slugifyTask(input.requirement)
  const agents = normalizeAgentList(input.agents)
  const strategy = input.strategy ?? 'temp-branch'
  const projectLabel = input.project
    ? `${input.project.name} (id: ${input.project.id}, kind: ${input.project.kind})`
    : input.projectName || input.projectId || 'none (Bot workspace)'

  const lines: string[] = [
    '[Work Modes Dispatch]',
    `- Command: ${command}`,
    `- Mode: ${input.mode}`,
    `- Task slug: ${slug}`
  ]

  if (input.mode !== 'quick') {
    lines.push(
      `- Multi-line: ${
        input.multiLine
          ? `enabled (strategy: ${strategy}, agents: ${agents.length > 0 ? agents.join(', ') : 'claude, codex'})`
          : 'disabled'
      }`
    )
    lines.push(`- Project: ${projectLabel}`)
    if (input.masterWorkspace) {
      lines.push(
        `- Master worktree: ${input.masterWorkspace.selector ?? `id:${input.masterWorkspace.id}`} (branch: ${input.masterWorkspace.branch ?? 'unknown'})`
      )
    }
    if (input.sourceWorkspace) {
      lines.push(
        `- Source worktree: ${input.sourceWorkspace.selector ?? `id:${input.sourceWorkspace.id}`} (branch: ${input.sourceWorkspace.branch ?? 'unknown'})`
      )
    }
    if (input.baseSha) {
      lines.push(`- Base SHA: ${input.baseSha}`)
    }
    if (input.preparedTaskWorktree) {
      const wt = input.preparedTaskWorktree
      lines.push(
        `- Pre-created task worktree: ${wt.selector} (branch: ${wt.branch}, path: ${wt.path}, owner: project / botOwner=null${wt.reused ? ', reused' : ''})`
      )
    }
    if (input.preparedCandidates && input.preparedCandidates.length > 0) {
      lines.push('- Pre-created candidate worktrees (owner: project / botOwner=null):')
      for (const candidate of input.preparedCandidates) {
        lines.push(
          `  - ${candidate.name}: ${candidate.selector} (branch: ${candidate.branch}, path: ${candidate.path}${candidate.reused ? ', reused' : ''})`
        )
      }
    }
  }

  if (input.mode === 'take') {
    if (input.takeoverTarget === 'master') {
      const masterSelector = input.masterWorkspace
        ? (input.masterWorkspace.selector ?? `id:${input.masterWorkspace.id}`)
        : 'main checkout'
      lines.push(`- Takeover target: project main worktree (${masterSelector})`)
      lines.push('- Origin parent: none (--no-parent)')
    } else if (input.takeoverTarget === 'existing' && input.existingWorkspace) {
      lines.push(
        `- Takeover target: existing worktree ${input.existingWorkspace.selector ?? `id:${input.existingWorkspace.id}`} (${input.existingWorkspace.name})`
      )
      lines.push(
        `- Origin parent: ${input.existingWorkspace.parentWorktreeId ?? input.masterWorkspace?.id ?? 'none'}`
      )
    } else {
      lines.push(`- Takeover target: new task worktree (task/${slug})`)
      lines.push(`- Origin parent: ${input.masterWorkspace?.id ?? 'none'}`)
    }
  }

  lines.push(
    '',
    '## Requirement',
    input.requirement.trim() || '(no requirement provided)',
    '',
    '## Expected Protocol',
    'Follow the `/work` skill rules:'
  )

  if (input.mode === 'quick') {
    lines.push('1. Execute directly in the Bot workspace (do not clone code repos here).')
    lines.push('2. Deliver a concise summary and artifact paths to the user.')
  } else if (input.mode === 'op') {
    const masterSelector = input.masterWorkspace
      ? (input.masterWorkspace.selector ?? `id:${input.masterWorkspace.id}`)
      : 'id:<repoId>::<masterPath>'
    if (input.preparedTaskWorktree) {
      const taskWt = input.preparedTaskWorktree
      lines.push(
        `1. Project-owned task worktree \`${taskWt.selector}\` (\`${taskWt.branch}\`) is ALREADY pre-created outside any Bot session (\`botOwner: null\`). **NEVER call \`orca worktree create\` or \`worker-start --worktree new-child\`** from inside a Bot session (doing so stamps \`botOwner\` and moves the worktree under the Bot sidebar).`
      )
      if (input.multiLine && input.preparedCandidates && input.preparedCandidates.length > 0) {
        lines.push(
          `2. Dispatch verbatim identical briefs via \`orca orchestration worker-start --worktree <candidateSelector> --agent <agent> --spec-file <tmp>\` (omit \`--repo\`) to each pre-created candidate worktree above, compare diffs vs base SHA, merge the winner into \`${taskWt.branch}\` (\`${taskWt.selector}\`), and re-test.`
        )
      } else if (input.multiLine) {
        lines.push(
          `2. Run multi-line (${strategy}) with verbatim identical briefs for [${agents.join(', ') || 'claude, codex'}] against existing project-owned worktrees (do not create new worktrees from the Bot session), compare diffs vs base SHA, merge into \`${taskWt.branch}\`, and re-test.`
        )
      } else {
        lines.push(
          `2. Dispatch worker(s) directly into the pre-created project worktree via \`orca orchestration worker-start --worktree "${taskWt.selector}" --agent <agent> --spec-file <tmp>\` (omit \`--repo\`).`
        )
      }
      lines.push(
        `3. Verify via \`orca worktree ps --json\` that \`${taskWt.selector}\` remains under the Project (\`bot: null\`) with \`parent.selector\` equal to \`${masterSelector}\` (NEVER a Bot \`folder:<uuid>\`).`
      )
      lines.push('4. Track status in a Bot Item and summarize results with verification evidence.')
    } else {
      lines.push(
        `1. Keep all worktrees under the Project sidebar tree (parent explicitly to master \`${masterSelector}\`, NEVER \`worker-start --worktree new-child\` directly from a Bot session; note that calling \`orca worktree create\` inside a Bot session stamps \`botOwner\` and places it under the Bot sidebar).`
      )
      if (input.multiLine) {
        lines.push(
          `2. Run multi-line (${strategy}) with verbatim identical briefs for [${agents.join(', ') || 'claude, codex'}], compare diffs vs base SHA, merge into \`task/${slug}\`, and re-test.`
        )
      } else {
        lines.push(`2. Create/reuse \`task/${slug}\` parented to the project master and execute the task.`)
      }
      lines.push(
        `3. Immediately after creating \`task/${slug}\` (or any candidate worktree), run \`orca worktree ps --json\` and verify \`parent.selector\` equals \`${masterSelector}\` (NEVER a Bot \`folder:<uuid>\`). If any worktree was parented under a Bot, immediately reparent it via \`orca worktree set --worktree <selector> --parent-worktree "${masterSelector}"\`.`
      )
      lines.push('4. Track status in a Bot Item and summarize results with verification evidence.')
    }
  } else {
    lines.push(
      '1. Record `originParentWorktreeId`, `repoId`, `baseSha`, and `taskWorktreeId` in a Bot Item before reparenting.'
    )
    if (input.takeoverTarget === 'master') {
      const masterSelector = input.masterWorkspace
        ? (input.masterWorkspace.selector ?? `id:${input.masterWorkspace.id}`)
        : '<masterSelector>'
      lines.push(
        `2. Verify clean main working tree (\`git status --porcelain\` empty), then run \`orca worktree set --worktree ${masterSelector} --parent-worktree current\`.`
      )
    } else if (input.takeoverTarget === 'existing') {
      lines.push('2. Reparent the selected existing worktree under `current` (this Bot).')
    } else {
      lines.push(`2. Create \`task/${slug}\` with \`--parent-worktree current\` (leave project master untouched).`)
    }
    if (input.multiLine) {
      lines.push(
        `3. Run multi-line (${strategy}) candidates parented under \`task/${slug}\`, compare against base SHA, integrate winner into \`task/${slug}\`, and re-test.`
      )
      lines.push(
        '4. On completion, ALWAYS ask the user: Return to Project, Keep under Bot, or Merge & Clean Up.'
      )
    } else {
      lines.push(
        '3. On completion, ALWAYS ask the user: Return to Project, Keep under Bot, or Merge & Clean Up.'
      )
    }
  }

  return lines.join('\n')
}
