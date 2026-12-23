---
name: work-multi
description: >-
  多线对比开发（Multi-line）——基于 op 或 take 的 task/<slug> 同基线派发多个 Agent 并行实现，对比 diff/测试后择优合入；项目会话内不写 @Bot（或带 --local）默认由当前会话直接协调，写 @Bot 则交由该 Bot 协调。
  Orca Multi-line comparison shortcut (/work-multi): fan out the same brief across selected agents on an `op` (local Project-session coordination by default unless `@Bot` is named) or `take` base via `task/<slug>`, compare diffs/tests, and merge the winner.
---

# `/work-multi` — Multi-Line Development Shortcut

This is a thin shortcut entry for `/work ... --multi`. **Single source of truth**: read and follow `../work/SKILL.md` together with `../work/references/multi-line-guide.md` (in the sibling `work/` directory) with **Multi-line mode (`--multi`)** preselected.

## Invocation & Behavior
- Equivalent syntax: `/work op|take [@Bot] [project] <requirement> --multi [--agents a,b] [--pool] [--local]`.
- **Base Ownership & Coordinator**:
  - Default to `op` (project-parented `task/<slug>`, `botOwner: null`) unless the user passes `--take` / requests Takeover (in which case use `take` under a Bot).
  - In a **Project session** using `op`: if **no `@Bot`** is named (or `--local` is passed), coordinate the entire multi-line run **directly in the current Project session** (no Bot handoff needed). If **`@Bot`** is explicitly named, pre-create `task/<slug>` and `ml/<slug>/<agent>-<n>` here first and hand off the pre-created selectors to that Bot.
- **Strict 11-Step Protocol**:
  1. Lock `baseSha` from the project main checkout and create/ensure `task/<slug>` (in `op` mode, create `task/<slug>` and `ml/<slug>/<agent>-<n>` in the Project session or Work Modes plugin worker so `botOwner` stays `null`; in `take` mode, Bot creates them and records `originParentWorktreeId`).
  2. Dispatch workers directly with `orca orchestration worker-start --worktree <candidateSelector> --agent <agent> --spec-file <tmp>` (omitting `--repo`); when a Bot receives pre-created `op` selectors, it MUST NOT call `orca worktree create`.
  3. Dispatch the verbatim identical brief via `--spec-file` with explicit parallel resource isolation rules.
  4. Compare every candidate against `baseSha` in a structured table, merge the winner into `task/<slug>` (`git merge --abort` immediately on any conflict), re-run full verification, and clean up candidate worktrees.
- CLI & multi-line templates: `../work/references/commands-and-cli.md` and `../work/references/multi-line-guide.md`.
