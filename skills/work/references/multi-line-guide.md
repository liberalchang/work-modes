# Multi-Line Development Guide (`--multi` / `/work-multi`)

Multi-line mode (`--multi`, or the `/work-multi` shortcut) runs two or more coding agents in parallel on the **same requirement**, compares their diffs and verification evidence from a locked base commit, and integrates the best result into `task/<slug>`.

---

## 1. Strategy A: Per-Task Temporary Branches (`temp-branch`, Default)

### Topology

```
[op mode]   Project Master ──▶ task/<slug> (integration root)
                                 ├── ml/<slug>/claude-1   ("<slug> · claude-1")
                                 └── ml/<slug>/codex-2    ("<slug> · codex-2")

[take mode] Bot Home       ──▶ task/<slug> (integration root, originParent recorded)
                                 ├── ml/<slug>/claude-1   ("<slug> · claude-1")
                                 └── ml/<slug>/codex-2    ("<slug> · codex-2")
```

### Step-by-Step Lifecycle

1. **Lock `base_sha`**:
   - Run `git -C <masterPath> rev-parse HEAD` and record the exact SHA. Every candidate starts from this identical commit.
2. **Create integration worktree `task/<slug>`**:
   - In `op` mode: **pre-create in the Project session or Work Modes plugin worker** (outside any Bot session, so `botOwner: null`) with `--parent-worktree "id:<repoId>::<masterPath>"`.
   - In `take` mode: Bot creates with `--parent-worktree current`.
   - Use `--branch task/<slug> --base-branch <base_sha>`.
3. **Create candidate worktrees**:
   - For each `(agent, index)` (1-based, e.g. `claude-1`, `codex-2`):
     - Branch: `ml/<slug>/<agent>-<index>`
     - Display name: `<slug> · <agent>-<index>`
     - Parent: `--parent-worktree "id:<repoId>::<taskPath>"`
     - Base: `--base-branch <base_sha>`
   - In `op` mode, create these candidate worktrees in the Project session (coordinating locally right here if no `@Bot` was specified, or handing off the pre-created selectors when `@Bot` was named) or in the plugin worker, so every worker is started via `orca orchestration worker-start --worktree <candidateSelector>` (omitting `--repo`) without a Bot ever calling `orca worktree create`.
4. **Dispatch verbatim identical brief** (see Section 3 below) via `--spec-file`.
5. **Wait for all candidates to settle**:
   - Each candidate runs build/tests and commits locally on its own branch.
   - Candidates must NEVER push to a remote or touch sibling worktrees.
6. **Inspect and compare every candidate against `<base_sha>`**:
   - `git -C <taskPath> diff <base_sha>..ml/<slug>/<agent>-<index> --stat`
   - `git -C <taskPath> diff <base_sha>..ml/<slug>/<agent>-<index>`
   - Fill out the Comparison Table (Section 4).
7. **Integrate into `task/<slug>`**:
   - If one candidate clearly wins on correctness, test coverage, and cleanliness:
     - Recommend the winner and merge into `task/<slug>`:
       ```bash
       git -C <taskPath> merge --no-ff ml/<slug>/<winner> -m "Merge candidate <winner> into task/<slug>"
       ```
   - If two candidates are close or you want to cherry-pick a standout module/test from a non-winner:
     - Present the comparison table and **pause for user confirmation** before combining.
     - Selective file adoption:
       ```bash
       git -C <taskPath> checkout ml/<slug>/<other> -- path/to/file.ts
       ```
     - Commit-level adoption:
       ```bash
       git -C <taskPath> cherry-pick <commitSha>
       ```
8. **Conflict guard**:
   - If `git merge` or `git cherry-pick` reports any conflict:
     ```bash
     git -C <taskPath> merge --abort   # or: git -C <taskPath> cherry-pick --abort
     ```
   - Immediately report the conflicting files and ask the user how to proceed. Never silently force-resolve.
9. **Re-verify on `task/<slug>`**:
   - Run the project's full lint, typecheck, build, and test suite on `task/<slug>` after merging.
10. **Clean up candidate worktrees (keep branches until final delivery)**:
    - If `autoRemoveCandidateWorktrees` is enabled (default `true`):
      ```bash
      orca worktree rm --worktree "id:<repoId>::<candidatePath>" --json
      ```
    - Keep `ml/<slug>/*` Git branches until `task/<slug>` is merged to main or its PR is merged; then delete them with `git branch -D ml/<slug>/<candidate>` once the user confirms.
11. **Final delivery gate**:
    - Ask the user whether to merge `task/<slug>` into main, open a PR, or keep working on it (plus Return vs Keep if in `take` mode).

---

## 2. Strategy B: Long-Lived Pool (`--pool`, Compatibility Mode)

When `--pool` is requested (or `multiLineStrategy: "pool"` is configured):

1. Reuse persistent candidate worktrees named `children_<mainBranch>_<agent>-<n>` (parented to the project main worktree in `op`, or temporarily parented to `task/<slug>` in `take`).
2. Before dispatching a new task:
   - Verify each pool worktree has a clean working tree (`git status --porcelain`). If dirty, stop and ask the user before resetting.
   - Fast-forward or align each pool worktree to `<base_sha>` (`git checkout -B ml/<slug>/<agent>-<n> <base_sha>` or fast-forward its pool branch to `<base_sha>`).
3. Run the same verbatim brief dispatch, comparison, integration, and verification steps as Strategy A.
4. After integration, **do NOT remove** pool worktrees; fast-forward/sync them back to the updated integration/main branch when the user approves so they are ready for the next task.

---

## 3. Verbatim Identical Candidate Brief Template

Send the exact same brief file to every candidate (only the isolated slot metadata at the bottom may specify non-overlapping port/tempdir numbers):

```markdown
# Multi-Line Candidate Brief

## Task Goal
<exact user requirement>

## Base Commit & Scope
- Base SHA: `<base_sha>`
- Branch: `<candidate_branch>` (commit your work locally here; do NOT push)
- Forbidden edits: do not modify unrelated files, secrets, lockfiles (unless required), or `.orca/`

## Acceptance Criteria
1. <criterion 1>
2. <criterion 2>
3. All relevant unit/integration tests pass locally with exact command output reported.

## Parallel Isolation Rules
- Multiple agents are running concurrently in sibling worktrees on this machine.
- Use an isolated port / temp directory / test database (do not bind shared default ports or write into global user directories).
- Clean up any temporary test directories you create.

## Delivery Checklist
- Commit all changes locally on your assigned branch with a clean `git status`.
- Report: commit SHA, files changed, exact test/build commands run and results, and any known risks.
```

---

## 4. Comparison Rubric & Decision Gate

Present this table to the user after all candidates complete:

| Candidate | Agent / Branch | Diff Stat (vs Base) | Build & Tests | Code Quality & Maintainability | Risks / Gaps | Standout Modules |
| --- | --- | --- | --- | --- | --- | --- |
| A | `<agent-1>` (`ml/<slug>/...`) | `+X / -Y` (`N` files) | Pass / Fail | Concise assessment | Known edge cases | Reusable helpers/tests |
| B | `<agent-2>` (`ml/<slug>/...`) | `+X / -Y` (`N` files) | Pass / Fail | Concise assessment | Known edge cases | Reusable helpers/tests |

### Decision Rules
- **Auto-recommend & merge** only when one candidate passes all tests, has zero critical risks, and clearly dominates the others.
- **Pause and ask the user** whenever:
  - Two or more candidates are close in quality,
  - Combining files/commits across candidates is desirable,
  - All candidates have test failures or unresolved risks, or
  - Any merge conflict occurs.
