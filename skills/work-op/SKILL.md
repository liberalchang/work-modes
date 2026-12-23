---
name: work-op
description: >-
  操作员模式（Operator）——在项目主工作区下创建子工作树（botOwner: null）；项目会话内不写 @Bot（或带 --local）由当前会话直接协调，写 @Bot 则预建树后交 Bot 远程编排。
  Orca Operator mode shortcut (/work-op): keep task worktrees under the Project sidebar tree (`botOwner: null`), coordinating locally in the current Project session by default or delegating to `@Bot` when named.
---

# `/work-op` — Operator Mode Shortcut

This is a thin shortcut entry for `/work op`. **Single source of truth**: read and follow `../work/SKILL.md` (the sibling `work/SKILL.md` in the same skills root) with **Operator mode (`op`)** preselected.

## Invocation & Behavior
- Equivalent syntax: `/work op [@Bot] [project] <requirement> [--multi] [--agents a,b] [--pool] [--local]`.
- **From a Project worktree**:
  - **No `@Bot` mentioned (or `--local`) → Local Coordination**: do NOT ask for a Bot or send a handoff; create/reuse `task/<slug>` (and `ml/<slug>/*` if `--multi` non-`--pool`) under the project main worktree right here (`botOwner: null`), dispatch worker(s) directly with `orca orchestration worker-start --worktree <selector>` (omitting `--repo`), and complete verification/delivery in the current Project chat.
  - **`@Bot` explicitly mentioned → Pre-Create + Bot Relay**: pre-create (or reuse non-Bot-owned) `task/<slug>` (and `ml/<slug>/*` if `--multi` non-`--pool`) right inside the Project session (`--parent-worktree "id:<repoId>::<masterPath>"`), verify `bot: null` via `orca worktree ps --json`, send the structured handoff containing the pre-created selector(s) to the target Bot (`orca orchestration send --type handoff --body-file <tmp>`), reply in one line, and stop immediately.
- **From a Bot session**:
  - If receiving a `[Work Modes Dispatch]` with `Pre-created task worktree` (and optional `Pre-created candidate worktrees`), **NEVER call `orca worktree create` or `worker-start --worktree new-child`**; dispatch workers directly into the pre-created project selector(s) with `orca orchestration worker-start --worktree <selector> --agent <agent> --spec-file <tmp>` (omitting `--repo`).
  - If invoked directly in a Bot session without a pre-created project worktree, warn the user that creating worktrees from inside a Bot stamps `botOwner: { how: "created" }` (placing it under the Bot sidebar) and recommend starting `/work-op` from the Project chat (locally or with `@Bot`) or Work Modes plugin panel (or switching to `take`).
- **Mandatory Lineage Guardrail**: verify via `orca worktree ps --json` that every `op` worktree has `bot: null` and `parent.selector` under the Project tree (NEVER a Bot `folder:<uuid>`).
- CLI & handoff details: `../work/references/commands-and-cli.md`.
