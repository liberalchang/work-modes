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
- **Dual-Entry**:
  - From a **Project worktree**: act as a pure relay (`orca orchestration send --type handoff --body-file <tmp>`), reply in one line, and stop immediately.
  - From a **Bot session**: select/confirm project (guarding non-Git `folder` projects), then create or reuse `task/<slug>` explicitly parented to the project main worktree (`--parent-worktree "id:<repoId>::<masterPath>"`).
- **Mandatory Lineage Guardrail & `botOwner` Boundary**: immediately after creating `task/<slug>` (or any candidate worktree), run `orca worktree ps --json` and verify `parent.selector` equals the project main worktree (NEVER a Bot `folder:<uuid>`). Never call `orca orchestration worker-start --worktree new-child` directly from a Bot session in `op` mode; if mis-parented, reparent immediately via `orca worktree set`. Note that any worktree newly created via `orca worktree create` from inside a Bot session carries `botOwner: { how: "created" }` which CLI `worktree set` does not strip; for true project-sidebar Operator mode, initiate from a Project worktree (or detach via sidebar right-click `父级与子级 → 移至项目`).
- CLI & handoff details: `../work/references/commands-and-cli.md`.
