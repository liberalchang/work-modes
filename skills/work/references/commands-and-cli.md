# Orca CLI Reference & Handoff Protocol

This reference documents the exact Orca CLI commands, cross-shell quoting rules, `--parent-worktree` lineage rules, and canonical handoff payload shared by `/work` (plus shortcut aliases `/work-op`, `/work-take`, `/work-multi`, `/work-return`) and the `work-modes` Orca plugin.

---

## 1. Core Orca CLI Cheat Sheet

### Projects & Repositories
```bash
# List registered projects (Git repos and folders)
orca repo list --json

# Register an existing directory as a project
orca repo add <path> --json
```

### Worktrees & Lineage
```bash
# Inspect current workspace (when running inside an Orca session)
orca worktree current --json

# List all worktrees with lineage (parentWorktreeId, childWorktreeIds, workspaceKind, botHome)
orca worktree ps --json

# List worktrees for a specific repo
orca worktree list --repo id:<repoId> --json

# Create an Operator-mode worktree parented to the project's main worktree
# IMPORTANT: Run this from a Project session or the plugin worker (NOT inside a Bot session),
# so Orca leaves `botOwner: null` and keeps the worktree & dispatched worker under the Project sidebar.
orca worktree create \
  --repo id:<repoId> \
  --name <slug> \
  --branch task/<slug> \
  --base-branch <baseSha> \
  --parent-worktree "id:<repoId>::<masterPath>" \
  --json

# Post-create lineage check for Operator (`op`) mode:
# Run `orca worktree ps --json` immediately after creating `task/<slug>` (or any candidate worktree)
# and confirm `bot` is null AND `parent.selector` equals `id:<repoId>::<masterPath>` (NEVER a Bot `folder:<uuid>`).
# Then hand off the pre-created selector(s) to the Bot so the Bot only calls `worker-start --worktree <selector>`.

# Create a Takeover-mode worktree parented under the current Bot
orca worktree create \
  --repo id:<repoId> \
  --name <slug> \
  --branch task/<slug> \
  --base-branch <baseSha> \
  --parent-worktree current \
  --json

# Create a Multi-line candidate worktree parented under task/<slug>
orca worktree create \
  --repo id:<repoId> \
  --name "<slug> · <agent>-<n>" \
  --branch ml/<slug>/<agent>-<n> \
  --base-branch <baseSha> \
  --parent-worktree "id:<repoId>::<taskWorktreePath>" \
  --json

# Reparent a worktree (e.g. Takeover -> Return to Project master)
orca worktree set \
  --worktree "id:<repoId>::<worktreePath>" \
  --parent-worktree "id:<repoId>::<masterPath>" \
  --json

# Detach parent lineage (return a top-level checkout such as --master)
orca worktree set \
  --worktree "id:<repoId>::<worktreePath>" \
  --no-parent \
  --json

# Remove a finished candidate or task worktree (does NOT force-delete Git branch unless requested)
orca worktree rm --worktree "id:<repoId>::<worktreePath>" --json
```

### Bots, Items & Agents
```bash
# List Bots
orca bot list --json

# Track a task / takeover lineage inside a Bot Item
orca bot item add --title "<title>" --description "<lineage & goal>" --done-means "<acceptance>" --json
orca bot item list --json
orca bot item comment --item <id> --body "<update>" --json
orca bot item done --item <id> --json

# List installed coding agents
orca agent installed --json
```

### Inter-Agent Handoff & Worker Dispatch
```bash
# Send structured handoff to a Bot (ALWAYS use --body-file for multiline text)
orca orchestration send \
  --to bot:<botName> \
  --type handoff \
  --subject "<short title>" \
  --body-file <path-to-temp-file> \
  --json

# Start a worker inside an EXISTING worktree (omit --repo when --worktree is explicit)
orca orchestration worker-start \
  --from <coordinatorSessionHandle> \
  --worktree "id:<repoId>::<targetWorktreePath>" \
  --agent <agentId> \
  --spec-file <path-to-brief-file> \
  --json

# Reply to a worker question
orca orchestration reply --from <coordinatorSessionHandle> --id <messageId> --body "<answer>" --json
```

---

## 2. Cross-Shell Quoting Rules (Windows PowerShell vs Bash)

Multiline task briefs, quotes, backticks, and `$` signs frequently break when passed inline on the command line.

1. **Always prefer file flags** (`--body-file <tmp>`, `--spec-file <tmp>`) instead of inline `--body` / `--spec` or heredocs (`<< 'EOF'`, which fail in Windows PowerShell 5.1).
2. **PowerShell 5.1**:
   - Do **NOT** use `&&` or `||`; use `;` and check `$LASTEXITCODE`.
   - Use single quotes `'...'` for literal strings containing `$` or backticks; escape an embedded single quote as `''`.
   - Write UTF-8 temp files cleanly:
     ```powershell
     $tmp = Join-Path $env:TEMP ("work-handoff-" + [guid]::NewGuid().ToString("N") + ".md")
     Set-Content -Path $tmp -Value $payload -Encoding UTF8
     orca orchestration send --to 'bot:<botName>' --type handoff --subject '<title>' --body-file $tmp --json
     Remove-Item -Path $tmp -ErrorAction SilentlyContinue
     ```
3. **POSIX Bash / Zsh**:
   - Single-quote literal values and escape embedded single quotes as `'\''`.
   - Write temp files with `mktemp` and remove in `trap` or immediately after `orca orchestration send`.

---

## 3. `--parent-worktree` Pitfalls

| Scenario | Correct Flag | Pitfall to Avoid |
| --- | --- | --- |
| Operator (`op`) task worktree | Create from **Project session** (coordinating locally when no `@Bot` is named, or pre-creating before handing off to `@Bot`) or **plugin worker** with `--parent-worktree "id:<repoId>::<masterPath>"`, verify `bot: null`, then call `worker-start --worktree <selector>` | Do NOT run `orca worktree create` or `worker-start --worktree new-child` from inside a Bot session — Orca stamps `botOwner: { how: "created" }` which overrides `parentWorktreeId` in the sidebar and cannot be stripped by `worktree set`. |
| Takeover (`take`) task worktree created by a Bot | `--parent-worktree current` (or `folder:<botFolderId>`) | Always record `originParentWorktreeId` before reparenting so `/work-return` (`/work return`) restores exact lineage. |
| Multi-line candidate worktree (`ml/<slug>/*`) | `--parent-worktree "id:<repoId>::<taskPath>"` | Never parent candidates directly under the Bot if `task/<slug>` exists; parenting under `task/<slug>` keeps cascade return clean. |
| Returning `--master` or previously unparented worktree | `--no-parent` | Passing an empty `--parent-worktree ""` fails validation; use `--no-parent`. |

---

## 4. Workspace Kind Matrix

| `workspaceKind` | Example `worktreeId` | Can be a parent? | Can be reparented (`worktree set --parent-worktree`)? | Supports `git worktree`? | Supported `/work` modes |
| --- | --- | --- | --- | --- | --- |
| `git` | `<repoId>::<path>` | Yes | Yes | Yes | `op`, `take`, `--multi`, `return` |
| `folder` | `folder:<uuid>` (non-Bot project folder) | Yes (group folder) | **No** (refused by Orca) | **No** | `quick`, direct-path `op` (ask before `git init`) |
| `folder-workspace` | `folder:<uuid>` (`repo: "Bots"`, `botHome: true`) | Yes (owns takeovers) | **No** (Bot home) | **No** | `quick` (and owner of `take` children) |

---

## 5. Canonical Structured Handoff Payload

Both the Pure Relay (`/work` run inside a Project Agent session) and the `work-modes` Orca plugin emit this format so any Bot recognizes it deterministically:

```markdown
[Work Modes Dispatch]
- Command: /work take my-project "Add rate limiting" --multi --agents claude,codex
- Mode: take
- Multi-line: enabled (strategy: temp-branch, agents: claude, codex)
- Takeover target: new task worktree (task/add-rate-limiting)
- Project: my-project (id: <repoId>, kind: git)
- Master worktree: id:<repoId>::<masterPath>
- Source worktree: id:<repoId>::<sourcePath> (branch: main)
- Base SHA: <40-char-sha-or-HEAD>
- Pre-created task worktree: id:<repoId>::<taskPath> (branch: task/<slug>, owner: project / botOwner=null)   # included for Git `op` mode
- Pre-created candidate worktrees (owner: project / botOwner=null):                                         # included for Git `op --multi`
  - <slug> · claude-1: id:<repoId>::<cand1Path> (branch: ml/<slug>/claude-1)
  - <slug> · codex-2: id:<repoId>::<cand2Path> (branch: ml/<slug>/codex-2)

## Requirement
<verbatim user requirement>

## Expected Protocol
Follow the `/work` skill:
1. Track lineage in a Bot Item (`originParentWorktreeId`, `repoId`, `baseSha`, `taskWorktreeId`).
2. Execute according to Mode (`quick` | `op` | `take`) and Multi-line flag (`--multi` / `--pool`).
3. On completion in `take` mode, ask the user whether to Return to Project, Keep under Bot, or Merge & Clean Up.
```
