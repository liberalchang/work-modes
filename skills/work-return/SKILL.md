---
name: work-return
description: >-
  归还移交工作区（Return）——将 Bot 下的移交工作区及关联多线子工作区安全迁回原项目，不删除任何本地代码或分支。
  Orca Return Takeover shortcut (/work-return): reparent Bot-owned takeover worktree(s) and related multi-line child worktrees back under their original project parent without losing code.
---

# `/work-return` — Return Takeover Worktree Shortcut

This is a thin shortcut entry for `/work return`. **Single source of truth**: read and follow `../work/SKILL.md` (the sibling `work/SKILL.md` in the same skills root) with **Return mode (`return`)** preselected.

## Invocation & Behavior
- Equivalent syntax: `/work return [task|worktree]`.
- **Safe Non-Destructive Return**:
  1. Inspect `orca worktree ps --json` and Bot Items to locate Bot-parented takeover worktree(s) and their recorded `originParentWorktreeId` (if omitted and multiple active takeovers exist, list them and ask which to return).
  2. Reparent each target worktree back to its recorded `originParentWorktreeId` via `orca worktree set --worktree <selector> --parent-worktree <originParent>` (or `--no-parent` for project main / previously top-level worktrees).
  3. Cascade any unremoved `ml/<slug>/*` candidate child worktrees still parented under the Bot onto `task/<slug>` so zero orphan worktrees remain under the Bot.
  4. Re-check `orca worktree ps --json`: if the worktree was originally created inside a Bot session (`botOwner: { how: "created" }`), CLI `worktree set` moves `parentWorktreeId` back to the project but cannot clear `botOwner` — remind the user to complete detaching it in the sidebar via right-click `父级与子级 → 移至项目` (or remove the worktree after merging).
  5. **Never delete local files or Git branches** during return unless the user explicitly asks to clean them up.
- CLI reference: `../work/references/commands-and-cli.md`.
