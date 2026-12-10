---
name: work
description: >-
  统一工作流总入口 / 快捷直办（Quick）——支持 /work 交互向导及 /work-op、/work-take、/work-multi、/work-return 快捷子命令。
  Unified Orca workflow dispatcher & Quick mode (快捷直办), plus direct shortcuts
  /work-op (Operator), /work-take (Takeover), /work-multi (Multi-line), and
  /work-return (Return takeover worktree) across any Bot and any Git or folder
  project with dual-entry support (Project Agent pure relay or Bot orchestration).
---

# `/work` — Unified Orca Workflow Skill

`/work` unifies Orca development workflows into a clean **3 Ownership Modes × 2 Execution Modes** matrix so any user can launch the right workspace topology with a single command instead of memorizing Orca CLI flags.

```
Ownership Mode (where the workspace lives)
  ├── quick   (快捷直办)  Bot's own workspace — non-repo tasks
  ├── op      (操作员)    Stays under Project sidebar tree — Bot orchestrates remotely
  └── take    (移交)      Parented under Bot sidebar tree — Bot owns files & returns on completion

Execution Mode (composable onto `op` and `take`)
  ├── single  (默认单线)  Single integration worktree `task/<slug>`
  └── --multi (多线开发)  Parallel candidate worktrees `ml/<slug>/<agent>-<n>` compared & merged
```

---

## Command Syntax

Orca's `/` slash-command picker lists one top-level entry per skill directory, so `work-modes` ships `/work` together with 4 thin shortcut commands (`/work-op`, `/work-take`, `/work-multi`, `/work-return`) that all delegate here as the single source of truth:

| Command | Shortcut Alias | Meaning |
| --- | --- | --- |
| `/work` | — | Interactive guided wizard — ask for mode, project (if needed), multi-line option, and requirement |
| `/work quick <task>` | — | Run directly inside the Bot's own workspace (docs, notes, research, analysis) |
| `/work op [project] <requirement> [--multi] [--agents a,b] [--pool]` | `/work-op [project] <requirement> [...]` | Operator mode: Bot orchestrates on a project-parented worktree (`task/<slug>`) |
| `/work take [project] <requirement> [--multi] [--agents a,b] [--existing [wt]] [--master]` | `/work-take [project] <requirement> [...]` | Takeover mode: parent task worktree under Bot; record origin lineage for safe return |
| `/work op\|take [project] <requirement> --multi [--agents a,b] [--pool]` | `/work-multi [project] <requirement> [--take] [--agents a,b] [--pool]` | Multi-line comparison mode: fan out across selected agents on `op` (default) or `take` base via `task/<slug>`, verify & merge winner |
| `/work return [task\|worktree]` | `/work-return [task\|worktree]` | Return a Bot-parented takeover worktree (and any child worktrees) back to its project |
| `/work status` | — | List active takeovers, tracked Bot Items, and running multi-line candidates |

If required arguments are missing (for example `/work` with no arguments, or `/work op` without a project or requirement), run the **Interactive Wizard**:
1. Ask which mode the user wants (`quick` / `op` / `take` / `return` / `status`).
2. For `op` or `take`, list available projects (`orca repo list --json`) if none was specified.
3. Ask whether to enable `--multi` (and which agents from `orca agent installed --json`, defaulting to `claude,codex`).
4. Confirm the task requirement, then execute.

---

## Dual-Entry Protocol

Detect where `/work` was invoked before doing anything else.

### Entry 1: Invoked from a Project Agent Session (Pre-Create for `op`, Pure Relay for `take`/`quick`)

When you are running inside a **Project worktree** (not a Bot home folder):

1. Collect context:
   - `orca worktree current --json` (capture `worktreeId`, `repoId`, `branch`, `path`, `isMainWorktree`)
   - Resolve `masterWorktreeId` (`id:<repoId>::<masterPath>`) via `orca worktree ps --json` (if current is not main)
   - `git -C <masterPath> rev-parse HEAD` (locked `baseSha`) and `git status --porcelain` (dirty check)
   - `orca bot list --json` (available Bots)
2. Identify the target Bot:
   - If the user named a target Bot, use it.
   - Otherwise, ask the user which Bot should handle the task, listing the non-paused Bots from `orca bot list --json`.
3. **Mode-Specific Preparation BEFORE Relay**:
   - **If mode is `op` (including `/work-op` and default-`op` `/work-multi`) on a Git project**:
     Orca automatically stamps `botOwner: { how: "created" }` on any worktree created from inside a Bot session (pulling it under the Bot sidebar even if `--parent-worktree` points to the Project). Therefore, **you MUST create (or reuse an existing non-Bot-owned) project worktree(s) RIGHT HERE in the Project session before relaying to the Bot**:
     1. Create or reuse `task/<slug>` parented to the project main worktree:
        ```
        orca worktree create --repo id:<repoId> --name <slug> --branch task/<slug> --base-branch <baseSha> --parent-worktree "id:<repoId>::<masterPath>" --json
        ```
     2. If `--multi` (and not `--pool`), also create the candidate worktrees `ml/<slug>/<agent>-<n>` right here in the Project session, parented to `task/<slug>`:
        ```
        orca worktree create --repo id:<repoId> --name "<slug> · <agent>-<n>" --branch ml/<slug>/<agent>-<n> --base-branch <baseSha> --parent-worktree "id:<repoId>::<taskPath>" --json
        ```
     3. Immediately run `orca worktree ps --json` (or inspect the create output) to verify `parentWorktreeId` / `parent.selector` is under the Project AND `bot` / `botOwner` is absent (`null`).
     4. Include `Pre-created task worktree: id:<repoId>::<taskPath>` (and `Pre-created candidate worktrees` if `--multi`) plus `Base SHA` in the structured handoff payload so the Bot dispatches workers directly into them without calling `orca worktree create`.
   - **If mode is `take`, `quick`, or a non-Git `folder` project**:
     Act strictly as a **pure relay** — do **NOT** create any worktree here.
4. Write the structured handoff payload (see `references/commands-and-cli.md`) to a unique temp file and send it:
   - `orca orchestration send --to bot:<botName> --type handoff --subject "<short title>" --body-file <tmpFile> --json`
   - Include: `mode`, `multi`, `agents`, `pool`, `existing`/`master`, `repoId`, `masterWorktreeId`, `sourceWorktreeId`, `sourceBranch`, `baseSha`, `preparedTaskWorktree` / `preparedCandidates` (for Git `op`), and `requirement`.
   - Delete the temp file after the command finishes.
5. Reply to the user in **exactly ONE line** and **STOP immediately**:
   - For Git `op` (pre-created):
     ```
     已在项目下创建 task/<slug> 并按 op 转交给 <bot>，后续请在 <bot> 会话查看编排进度，或在项目侧边栏查看该工作树。
     ```
   - For `take` / `quick` / `folder`:
     ```
     已按 <mode> 转交给 <bot>，后续请在 <bot> 会话查看。
     ```
   - Do **NOT** launch workers, edit code files, or duplicate progress reports in the project chat.

### Entry 2: Invoked from a Bot Session (Direct Orchestration)

When you are running inside a **Bot home workspace** (or receiving a `[Work Modes Dispatch]` handoff):

1. If `project` was omitted for `op` or `take`, run `orca repo list --json` and ask the user to choose a project.
2. Check workspace kind before running Git/worktree commands (see **Folder Workspace Guard** below).
3. Create or update a Bot Item (`orca bot item add`) storing:
   - `mode`, `multi`, `repoId`, `masterWorktreeId`, `originParentWorktreeId`, `baseSha`, `taskWorktreeId`, and candidate worktrees (if `--multi`).
4. Respect user instructions and the Bot's own `SOUL.md` for single-line role splits (this skill governs workspace topology, brief parity, comparison/merge, and safe return — it does **not** hardcode which agent writes designs vs code).

---

## Mode Specifications

### 1. `quick` — 快捷直办 (Bot Workspace)

- Use for non-repository work: drafting documents, research summaries, meeting notes, calculations, or ad-hoc analysis.
- Execute directly inside the Bot's own workspace directory.
- **Hard Rule**: NEVER clone, initialize, or store code repositories inside a Bot's home folder. If the task touches a code repository, switch to `op` or `take`.

### 2. `op` — 操作员模式 (Project-Owned Tree)

- Bot orchestrates remotely, while all code worktrees and worker chats remain neatly under the **Project** in Orca's sidebar (`botOwner: null`).
- **Critical Architecture Rule (Project/Plugin Pre-Create, Bot Orchestrate)**:
  - Any worktree created via `orca worktree create` from **inside a Bot session** is automatically stamped by Orca with `botOwner: { how: "created" }`. Because `botOwner` overrides `parentWorktreeId` in Orca's sidebar (and `orca worktree set` cannot clear `botOwner`), a Bot-created worktree will appear under the Bot sidebar instead of the Project sidebar.
  - Conversely, when a worktree is created **outside** any Bot session (by the Project Agent in Entry 1, or by the Work Modes plugin worker) and the Bot dispatches into it via `orca orchestration worker-start --worktree <preCreatedSelector> --agent <agent> --spec-file <tmp>` (omitting `--repo`), Orca keeps `botOwner: null` and keeps both the worktree and the worker session under the Project tree.
- **When a Bot receives an `op` handoff with `Pre-created task worktree` (standard path)**:
  1. **NEVER call `orca worktree create` or `orca orchestration worker-start --worktree new-child`** from inside the Bot session.
  2. Dispatch worker(s) directly into the pre-created project worktree selector(s) (`Pre-created task worktree` for single-line, or `Pre-created candidate worktrees` for `--multi`) using `--worktree <selector>` and omitting `--repo`.
  3. Verify via `orca worktree ps --json` that the target worktree has `bot: null` and `parent.selector` under the Project master (`id:<repoId>::<masterPath>`), NEVER a Bot `folder:<uuid>`.
- **When `op` is invoked directly inside a Bot session WITHOUT a pre-created project worktree**:
  - Do **NOT** silently create a Bot-owned worktree and pretend it is true project-sidebar `op`.
  - Warn the user clearly about Orca's `botOwner: { how: "created" }` rule and ask them to either:
    1. Start `/work-op` from the **Project chat** or **Work Modes plugin panel** (recommended — pre-creates `task/<slug>` with `botOwner: null`),
    2. Reuse an **existing** non-Bot-owned project worktree they specify, or
    3. Switch to `take` mode (or proceed knowing they will need sidebar right-click `父级与子级 → 移至项目` to detach `botOwner`).
- **Expected Trade-off**: In `op` mode, the Bot chat's right-hand file panel shows the Bot's own folder, NOT the project's source files. Inform the user to open the project worktree when inspecting code files directly.

### 3. `take` — 移交模式 (Bot-Owned Tree with Safe Return)

- Bot temporarily owns the task worktree in its own sidebar subtree so the user can inspect files and track work directly under the Bot.
- **Default Strategy B (Dedicated Task Worktree)**:
  1. Lock `baseSha` from the project's main checkout (`git -C <masterPath> rev-parse HEAD`).
  2. Create `task/<slug>` parented under the Bot (`--parent-worktree current`):
     ```
     orca worktree create --repo id:<repoId> --name <slug> --branch task/<slug> --base-branch <baseSha> --parent-worktree current --json
     ```
  3. Record `originParentWorktreeId` (`id:<repoId>::<masterPath>`, or `null` for `--no-parent`), `repoId`, `baseSha`, and `taskWorktreeId` in a Bot Item (`orca bot item add`).
  4. The project's main checkout (`master` / `main`) stays untouched in the Project sidebar.
- **Existing Worktree Option (`--existing [worktree]`)**:
  - Take over an existing non-main feature worktree of the project.
  - Read its current `parentWorktreeId` from `orca worktree ps --json` and save it as `originParentWorktreeId` **before** reparenting:
    ```
    orca worktree set --worktree <existingSelector> --parent-worktree current --json
    ```
- **Explicit `--master` Fallback (Guardrailed)**:
  - Allowed **ONLY** when the user explicitly passed `--master` AND `git -C <masterPath> status --porcelain` is completely empty.
  - Refuse if the main checkout is dirty; recommend Default Strategy B (`task/<slug>`) instead.
  - Record `originParentWorktreeId: null` (`--no-parent`) so returning restores it as a top-level project checkout.
- **Mandatory Completion Choice**:
  When work in `take` mode completes, **ALWAYS** present three explicit choices to the user and wait for their decision:
  1. **归还到项目 (Return to Project)**: run `orca worktree set --worktree <taskWorktree> --parent-worktree <originParent>` (or `--no-parent` if `originParent` was `null`). Also check `orca worktree ps --json` for any unremoved child candidate worktrees whose parent is the Bot, and re-parent them under `<taskWorktree>` or remove them so **zero orphan worktrees** remain under the Bot. Re-check `orca worktree ps --json` afterward: if the worktree was originally created inside a Bot session (`botOwner: { how: "created" }`), CLI `worktree set` restores `parentWorktreeId` to the project but cannot clear `botOwner` — inform the user honestly to finish detaching it in the sidebar via right-click `父级与子级 → 移至项目` (or remove the worktree after merging).
  2. **保留在 Bot 下 (Keep under Bot)**: keep the worktree under the Bot for ongoing PR review follow-ups or phase-2 iterations.
  3. **合并并清理 (Merge & Clean Up)**: merge into the target branch or open a PR, then remove the task worktree (`orca worktree rm`).

### 4. `--multi` — 多线开发 (Composable onto `op` and `take`)

Use `--multi` to dispatch the **same requirement** to multiple agents in parallel, compare their real diffs and test results, and integrate the strongest solution into `task/<slug>`. (This is practical solution selection, not strict controlled-context model benchmarking.)

#### Default Strategy: `temp-branch` (Integration Target Option A: `task/<slug>`)

Follow these 11 steps strictly (full templates and scoring rubric in `references/multi-line-guide.md`):

1. **Lock base SHA**: `baseSha = git -C <masterPath> rev-parse HEAD`.
2. **Create/ensure integration root `task/<slug>`** at `baseSha` (parented to project master in `op`, or to Bot `current` in `take`).
3. **Create `N` candidate worktrees** (default `N = 2`, e.g. `claude`, `codex`):
   - Branch: `ml/<slug>/<agent>-<n>`
   - Display name: `<slug> · <agent>-<n>`
   - Parent: explicitly `--parent-worktree <taskWorktreeSelector>`
   - Base: `--base-branch <baseSha>`
4. **Dispatch verbatim identical task brief** (`--body-file` / `--spec-file`) to every candidate worker. Include explicit parallel isolation rules (distinct ports, distinct temp dirs, distinct test DBs).
5. **Independent local delivery**: each candidate implements, runs self-tests, and commits locally on its `ml/<slug>/<agent>-<n>` branch (no secrets, no auto-push).
6. **Structured comparison against `baseSha`**:
   - Run `git diff <baseSha>..ml/<slug>/<agent>-<n> --stat` and inspect full diffs + verification outputs.
   - Present a structured comparison table (scope, build/test pass status, code quality, risks, standout modules).
7. **Selection & integration into `task/<slug>`**:
   - Clear winner: recommend it and merge with `git merge --no-ff ml/<slug>/<winner>` into `task/<slug>`.
   - Close call or cherry-picking highlights from non-winners (`git checkout <branch> -- <file>` / `git cherry-pick <sha>`): pause and ask the user before combining.
8. **Conflict guard**: on any merge conflict, run `git merge --abort` **immediately** and report the exact conflicted files to the user. NEVER force-resolve conflicts silently.
9. **Re-verify integrated result**: re-run the full build and test suite on `task/<slug>` after integration.
10. **Sidebar cleanup**: remove candidate worktrees (`orca worktree rm --worktree <candidateSelector>`) so the sidebar stays clean, while keeping `ml/<slug>/*` Git branches intact until final main merge/PR (or delete branches when the user asks).
11. **Final handoff choice**: ask the user how to finish `task/<slug>` (merge to main, open PR, or keep; and if in `take` mode, also ask Return vs Keep).

#### Optional Strategy: `--pool`

For teams that prefer long-lived reusable candidate worktrees (`children_<mainBranch>_<agent>-<n>`), follow the pool workflow in `references/multi-line-guide.md`.

---

## Folder Workspace Guard

Orca distinguishes three workspace kinds:
- `git`: standard Git worktree (supports `git worktree`, branching, and `--parent-worktree` reparenting).
- `folder`: non-Git project folder registered in Orca (can act as a parent group, **cannot** be reparented with `orca worktree set --parent-worktree`, and **cannot** run `git worktree`).
- `folder-workspace`: Bot home directory (`folder:<uuid>`, `repo: "Bots"`), which can own child Git worktrees in `take` mode.

When a user selects a `kind: "folder"` project:
- **DO** allow `quick` mode or direct path collaboration in `op` mode (without creating worktrees).
- **DO NOT** call `orca worktree create` or `orca worktree set --parent-worktree` on it.
- **DO NOT** run `git init` automatically. If the user wants `take` or `--multi`, explain why Git is required and ask explicit user consent before initializing a Git repository.

---

## References

- CLI commands, Windows/Bash quoting, `--parent-worktree` matrix, and canonical handoff payload: `references/commands-and-cli.md`
- Multi-line brief template, comparison rubric, cherry-pick/conflict recovery, and `--pool` workflow: `references/multi-line-guide.md`
