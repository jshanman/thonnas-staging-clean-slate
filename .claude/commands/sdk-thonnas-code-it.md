---
description: >-
  Implement the tasks of one phase of a published thonnas package and record
  per-file change artifacts
---
# /sdk-thonnas-code-it {n} — Implementation (per phase)

Implement every unchecked task in `phases/phase-{n}/tasks.md`, marking each `- [x]` as it completes,
and write change artifacts for review.

## Workflow position

```
/sdk-thonnas-plan-tasks-review {n} → [/sdk-thonnas-code-it {n}] ←── YOU ARE HERE
        ↓
/sdk-thonnas-code-review {n} → /sdk-thonnas-verify {n} → /sdk-thonnas-apply-learnings {n}
```

## Prerequisites

- `phases/phase-{n}/tasks.md` exists; `task_planning.status === "review_complete"` (preferred)
- Valid development branch

Phase number: argument, else `stages.implementation.current_phase`, else ask.

## Execution steps

### Step 1: Resume session and soft-check

Find the session with `stages.implementation.phases["{n}"]` and planning complete (latest
`updated_at`). If tasks are `drafted` but not reviewed, warn (strategy/guideline traceability and AC
coverage unvalidated) and suggest `/sdk-thonnas-plan-tasks-review {n}`; on continue append a
`deviations` entry (`from_stage: implementation`, `phase`, `step: task_planning`,
`expected_status: review_complete`). If `not_started`, refuse. For N > 1 soft-warn when
`phases["{n-1}"].learnings.status !== "complete"`.

### Step 2: Load context

1. `tasks.md` (unchecked `- [ ]` vs checked `- [x]`, with file/AC/strategy/guideline per task)
2. `feature.design.md` (phase scope, Strategy Decision Table, **contract injection map**, config and
   secrets table, packaging layout) and `feature.md` (AC text)
3. Coding draft guidance: aggregate
   `.thonnas/libs/sdlc-thonnas/generated/rules/aggregates/coding.draft.aggregate.md` if present, else
   each installed package's `sdlc/coding.draft.md`. **Strategy rules hook:** apply
   `strategy--*` rules whose banner lists the equivalent sdlc stage `code-it` (or `all`).
4. Previous learnings `phases/phase-{n-1}/learnings.md` (N > 1)

### Step 3: Update lifecycle (start)

Read the full `lifecycle.json`; set `stages.implementation.phases["{n}"].coding.status =
"in_progress"`, `started_at`, `stage.current_step = "coding"`, `updated_at`; history `{ …, "stage":
"implementation", "phase": n, "step": "coding", "command": "sdk-thonnas-code-it", "action":
"implementation_started", "actor": "chat" }`.

### Step 4: Implement tasks

Process in ID order unless dependencies require otherwise; skip `- [x]` tasks (resumption). For each
task: read it; create/modify the file; mark `- [x]` immediately; write the change artifact (Step 5).

Implementation shall statements:
- Code shall implement the strategy interface exactly as defined in the design (and, for DEFINE-NEW,
  from the TypeScript contract; other languages via the planned code generation).
- Every unit listed in the contract injection map shall receive the logger, metrics and dynamic-params
  contracts through dependency injection, shall log at the planned points with structured fields,
  shall emit the planned metrics, and shall read every tunable value from dynamic params with its
  declared default. No backend, exporter or provider for these contracts shall be implemented in the
  package; tests use the noop implementations.
- Side effects and strategies the package does not own shall be consumed only through thonnas
  contracts via DI (components ship noops; modules rely on the host's noop or wired implementation).
  No duplicate custom implementation of anything with a strategy + contract.
- Env vars shall be read only if declared in `thonnas-config.json` with the right prefix and
  `clonedTo` for mandated names; secrets only via `thonnas-secrets.json`; no hard-coded secrets.
- Add `@usecase` and `@intent` annotations per architecture guidance. Journey annotations apply to
  package-scoped journeys only.
- Examples and seed data shall be clearly labeled as reference-only.
- Follow the component/module/lib file placement in the design (module code paths; lib assets under
  `{repo}/lib`; generated files in the gitignored generated dir). For libs, keep the public
  surface snapshot current (`package-conformance.mjs --write-surface`) and never rename or remove
  a listed entry inside a major.

### Step 5: Change artifacts

For every file created/modified/deleted write `phases/phase-{n}/changes/{slug}.change.md`
(slug: path separators and dots → hyphens):

```markdown
# Change: {filename}
**File:** `{path}`  **Action:** created | modified | deleted  **Lines:** {a}-{b}
**Task:** T-{n}.{seq}  **Strategy:** {strategy.key | N/A}  **Addresses:** {ACs}  **Guideline:** {IDs}
## Intent
{1-2 sentences}
## Key Code
{10-30 relevant lines}
## Notes
{decisions, trade-offs, deviations}
```

### Step 6: Review manifest

After all tasks, write `phases/phase-{n}/changes/review-changes.tasks.md` listing every change artifact
as `- [ ] Review {slug}.change.md — T-{n}.{seq} — {strategy} — {action}`, grouped by area
(strategy implementation, contract injection, config/secrets, packaging, docs/prompts, tests).

### Step 6b: Journey impact check

Run `thonnas journeys impact` against the in-progress diff and resolve every `undeclared` entry by
adding the missing package-scoped journey or `@usecase <Name>` annotation, or by confirming the
change is outside any journey's scope (pure refactor, tooling, docs). Do not mark coding complete
with unresolved `undeclared` entries.

### Step 7: Update lifecycle (complete)

Set `coding.status = "implementation_complete"`, `completed_at`, `artifacts_count`, `updated_at`;
history `{ …, "command": "sdk-thonnas-code-it", "action": "implementation_complete", "actor": "chat",
"tasks_completed": n, "files_changed": n }`.

### Step 8: Instruct user

```
✅ Implementation complete for Phase {n} — {X}/{Y} tasks, {count} files changed
📁 tasks.md, changes/*.change.md, changes/review-changes.tasks.md
🚀 Next: `/sdk-thonnas-code-review {n}`
```

## What this command does NOT do

- ❌ Run reviews, generate task files, capture learnings, or advance phases
- ❌ Implement tasks from other phases or tasks not in the task file
- ❌ Skip unchecked tasks
