---
name: work-multi
description: >-
  多线对比开发（Multi-line）——基于 op 或 take 的 task/<slug> 同基线派发多个 Agent 并行实现，对比 diff/测试后择优合入。
  Orca Multi-line comparison shortcut (/work-multi): fan out the same brief across selected agents on an `op` or `take` base via `task/<slug>`, compare diffs/tests, and merge the winner.
---

# `/work-multi` — Multi-Line Development Shortcut

This is a thin shortcut entry for `/work ... --multi`. **Single source of truth**: read and follow `../work/SKILL.md` together with `../work/references/multi-line-guide.md` (in the sibling `work/` directory) with **Multi-line mode (`--multi`)** preselected.

## Invocation & Behavior
- Equivalent syntax: `/work op|take [project] <requirement> --multi [--agents a,b] [--pool]`.
- **Base Ownership Mode**: default to `op` (project-parented `task/<slug>`) unless the user passes `--take` / requests Takeover (in which case use `take` under the Bot); ask briefly if ambiguous.
- **Strict 11-Step Protocol**:
  1. Lock `baseSha` from the project main checkout and create/ensure `task/<slug>` (**in `op` mode, pre-create `task/<slug>` and `ml/<slug>/<agent>-<n>` in the Project session or Work Modes plugin worker so `botOwner` stays `null`**, then hand off the pre-created selectors to the Bot; in `take` mode, Bot creates them and records `originParentWorktreeId`).
  2. In `op` mode, Bot MUST NOT call `orca worktree create` when pre-created selectors are provided — dispatch workers directly with `orca orchestration worker-start --worktree <candidateSelector> --agent <agent> --spec-file <tmp>` (omitting `--repo`).
  3. Dispatch the verbatim identical brief via `--spec-file` with explicit parallel resource isolation rules.
  4. Compare every candidate against `baseSha` in a structured table, merge the winner into `task/<slug>` (`git merge --abort` immediately on any conflict), re-run full verification, and clean up candidate worktrees.
- CLI & multi-line templates: `../work/references/commands-and-cli.md` and `../work/references/multi-line-guide.md`.
