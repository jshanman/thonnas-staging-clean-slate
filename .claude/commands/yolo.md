---
description: >-
  [EXPERIMENTAL] Lifecycle orchestrator — run all lifecycle commands in order,
  looping phases until complete
---
# /yolo — Lifecycle Orchestrator (EXPERIMENTAL)

**⚠️ EXPERIMENTAL:** This command is provided for experimentation. Behavior and completion heuristics may change. Prefer running individual lifecycle commands when you need predictable control.

Run the full feature lifecycle in order: planning (requirements → review → architecture → review → optional install-deps → second arch review), then loop through each implementation phase (plan-tasks → review → code-it → code-review → verify → apply-learnings) until the feature is complete or you are told to stop.

## Workflow Overview

```
/plan-req
     ↓
/plan-req-review
     ↓
/plan-arch
     ↓
/plan-arch-review              # 1st pass
     ↓
/plan-install-deps             # if marketplace installs recommended; else skip
     ↓
/plan-arch-review              # 2nd pass after install (skip if install_deps skipped)
     ↓
┌── phase loop (n = 1, 2, 3, …) ──────────────────────────┐
│  /plan-tasks {n} → /plan-tasks-review {n}                 │
│       ↓                                                   │
│  /code-it {n} → /code-review {n}                          │
│       ↓                                                   │
│  /verify {n} → /apply-learnings {n}                       │
│       ↓                                                   │
│  If feature complete → /publish then exit; else n+1       │
└───────────────────────────────────────────────────────────┘
```

## Prerequisites

- Must be on a valid development branch (feature/*, feat/*, bugfix/*, hotfix/*, fix/*). If on `main` or `dev`, STOP and prompt the user to create/switch to the next available `feature/FEAT-{nnn}` (scan `project/features/` for highest FEAT number + 1, or FEAT-001), e.g. `git checkout -b feature/FEAT-001`.
- For a **new** feature: user has provided a feature description or prompt.
- For **resume**: an existing session exists under `project/features/{FEAT-ID}/sessions/`.

## Execution Steps

### Step 1: Determine Session and Starting Point

1. **Branch check:** Run `git branch --show-current`. If protected branch, STOP and prompt user to create/switch to next available `feature/FEAT-{nnn}` before continuing.
2. **Feature ID:** From branch name (e.g. `feature/FEAT-017-cli` → `FEAT-017`) or prompt user if absent.
3. **Resume vs new:**
   - List `project/features/{FEAT-ID}/sessions/`.
   - If no sessions → start from **plan-req** (new run).
   - If sessions exist → open the **latest** session’s `lifecycle.json` (by `updated_at`) and set starting point:
     - If `stages["planning.requirements"].review.status` !== `"complete"` → start at **plan-req** or **plan-req-review** as appropriate.
     - Else if architecture not drafted → **plan-arch**.
     - Else if `review.passes_completed` is 0 / missing and first arch review incomplete → **plan-arch-review** (1st).
     - Else if `marketplace_installs_pending` non-empty or `install_deps.status === "in_progress"` → **plan-install-deps**.
     - Else if `install_deps.status === "complete"` and `passes_completed < 2` → **plan-arch-review** (2nd).
     - Else if `stages["planning.architecture"].review.status` !== `"complete"` → **plan-arch-review**.
     - Else → start at **implementation**: set session path and current phase from `implementation.current_phase` (or 1 if unset). Begin phase loop at the **next step that is not yet complete** for that phase (e.g. if task_planning is drafted but not review_complete, run plan-tasks-review then continue).

### Step 2: Run Planning Sequence (If Not Already Complete)

Execute each command by **loading and following that command’s Execution Steps** from:

- `components/pm-thonnas/.rulesync/commands/plan-req.md`
- `components/pm-thonnas/.rulesync/commands/plan-req-review.md`
- `components/pm-thonnas/.rulesync/commands/plan-arch.md`
- `components/pm-thonnas/.rulesync/commands/plan-arch-review.md`
- `components/pm-thonnas/.rulesync/commands/plan-install-deps.md` (when pending installs exist)
- `components/pm-thonnas/.rulesync/commands/plan-arch-review.md` again after install (2nd pass)

Run in that order. Skip any stage that lifecycle.json already marks complete. After each step, re-read the session’s `lifecycle.json` so the next step sees current state.

### Step 3: Phase Loop — Until Feature Complete

For phase index **n** (starting at 1, or from `implementation.current_phase` when resuming mid-implementation):

1. **plan-tasks {n}** — Follow `.rulesync/commands/plan-tasks.md` (infer n from lifecycle if omitted).
2. **plan-tasks-review {n}** — Follow `.rulesync/commands/plan-tasks-review.md` (inline by default; sidecar only if `using sidecar`).
3. **code-it {n}** — Follow `.rulesync/commands/code-it.md`.
4. **code-review {n}** — Follow `.rulesync/commands/code-review.md` (inline by default; sidecar only if `using sidecar`).
5. **verify {n}** — Follow `.rulesync/commands/verify.md`.
6. **apply-learnings {n}** — Follow `.rulesync/commands/apply-learnings.md`.

After **apply-learnings {n}**:

- **Feature complete?** Consider the feature complete when **any** of:
  - The design doc (e.g. `feature.design.md`) states that phase n is the final phase or that all acceptance criteria are covered by phases 1..n.
  - Running **plan-tasks {n+1}** would produce no new tasks (e.g. design has no phase n+1 section or explicitly says “no further phases”).
  - User instructs to stop.
- If **not** complete: set n = n+1 (or next phase key if phases are non-numeric, e.g. 5a, 5b) and repeat from step 1 of the phase loop.
- If **complete**: exit loop, run `/publish` (follow `.rulesync/commands/publish.md`), then go to Step 4.

Use the session’s `lifecycle.json` and `implementation.phases` to resolve phase numbers and next phase keys when the design uses non-numeric phases.

### Step 4: Conclude

- Summarize what was done: planning stages completed, phases completed, whether `/publish` ran, and final lifecycle state.
- Remind the user that **yolo is experimental** and that individual commands give finer control.

## Important Notes

- **Review mode:** plan-req-review, plan-arch-review, plan-tasks-review, and code-review **default to inline**. Use sidecar only when the prompt includes `using sidecar` / `using ai-runner sidecar`.
- **Install deps:** After the 1st `/plan-arch-review`, if `marketplace_installs_pending` is non-empty, run `/plan-install-deps` then a 2nd `/plan-arch-review` before `/plan-tasks`.
- **Deviations:** Each sub-command may show soft-enforcement warnings. If the user (or you, in yolo mode) chooses to proceed anyway, deviations are recorded in `lifecycle.json`; continue without changing the orchestration order.
- **Interruption:** If the user asks to stop, or a command fails in a way that requires human intervention, stop the loop and report where you left off (stage and phase).
- **Single run:** You are executing one continuous run. For each sub-command, follow its command file once; do not spawn separate processes or chats unless the user explicitly asks for that.
