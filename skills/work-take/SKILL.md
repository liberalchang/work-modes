---
name: work-take
description: >-
  移交模式（Takeover）——在当前 Bot 下新建任务工作区、接管已有工作区或移交 --master，记录原归属并支持一键归还。
  Orca Takeover mode shortcut (/work-take): move or create a task worktree (or clean `--master`) under the current Bot with recorded origin lineage for safe return.
---

# `/work-take` — Takeover Mode Shortcut

This is a thin shortcut entry for `/work take`. **Single source of truth**: read and follow `../work/SKILL.md` (the sibling `work/SKILL.md` in the same skills root) with **Takeover mode (`take`)** preselected.

## Invocation & Behavior
- Equivalent syntax: `/work take [project] <requirement> [--multi] [--agents a,b] [--existing [wt]] [--master]`.
- **Dual-Entry**:
  - From a **Project worktree**: act as a pure relay to the chosen Bot, reply in one line, and stop immediately.
  - From a **Bot session**: enforce the Folder Workspace Guard (Git repos only), lock `baseSha`, record `originParentWorktreeId` in a Bot Item, and apply the selected target strategy:
    1. Default: create `task/<slug>` with `--parent-worktree current` (project main stays untouched).
    2. `--existing [wt]`: record current parent before reparenting under `current`.
    3. `--master`: allowed ONLY when `git status --porcelain` is empty; record `originParentWorktreeId: null` (`--no-parent`).
- **Mandatory Completion Choice**: on completion, always offer **归还到项目 (Return)**, **保留在 Bot 下 (Keep)**, or **合并并清理 (Merge & Clean Up)**.
- CLI & handoff details: `../work/references/commands-and-cli.md`.
