---
name: work-op
description: >-
  操作员模式（Operator）——在项目主工作区下创建子工作树，Bot 远程编排，创建后强制校验 orca worktree ps 归属。
  Orca Operator mode shortcut (/work-op): keep task worktrees under the Project sidebar tree, relay cleanly from Project sessions, and verify `orca worktree ps` lineage.
---

# `/work-op` — Operator Mode Shortcut

This is a thin shortcut entry for `/work op`. **Single source of truth**: read and follow `../work/SKILL.md` (the sibling `work/SKILL.md` in the same skills root) with **Operator mode (`op`)** preselected.

## Invocation & Behavior
- Equivalent syntax: `/work op [project] <requirement> [--multi] [--agents a,b] [--pool]`.
- **Dual-Entry (Project Pre-Create + Bot Orchestrate)**:
  - From a **Git Project worktree**: first pre-create (or reuse an existing non-Bot-owned) `task/<slug>` right inside the Project session (`--parent-worktree "id:<repoId>::<masterPath>"`) — plus `ml/<slug>/<agent>-<n>` candidate worktrees when `--multi` (non-`--pool`) — verify `bot: null` via `orca worktree ps --json`, send the structured handoff containing the pre-created selector(s) to the target Bot (`orca orchestration send --type handoff --body-file <tmp>`), reply in one line, and stop immediately.
  - From a **Bot session**:
    - If receiving a `[Work Modes Dispatch]` with `Pre-created task worktree` (and optional `Pre-created candidate worktrees`), **NEVER call `orca worktree create` or `worker-start --worktree new-child`**; dispatch workers directly into the pre-created project selector(s) with `orca orchestration worker-start --worktree <selector> --agent <agent> --spec-file <tmp>` (omitting `--repo`).
    - If invoked directly in a Bot session without a pre-created project worktree, warn the user that creating worktrees from inside a Bot stamps `botOwner: { how: "created" }` (placing it under the Bot sidebar) and recommend starting `/work-op` from the Project chat or Work Modes plugin panel (or switching to `take`).
- **Mandatory Lineage Guardrail**: verify via `orca worktree ps --json` that every `op` worktree has `bot: null` and `parent.selector` under the Project tree (NEVER a Bot `folder:<uuid>`).
- CLI & handoff details: `../work/references/commands-and-cli.md`.
