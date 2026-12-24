---
description: >-
  Generate implementation and verification task files for one phase of a
  published thonnas package
---
# /sdk-thonnas-plan-tasks {n} — Task planning (per phase)

Generate `phases/phase-{n}/tasks.md` and `phases/phase-{n}/tasks.verify.md` for a **single** phase of
the reviewed `feature.design.md`.

## Workflow position

```
/sdk-thonnas-plan-arch-review → [/sdk-thonnas-plan-tasks {n}] ←── YOU ARE HERE
        ↓
/sdk-thonnas-plan-tasks-review {n} → /sdk-thonnas-code-it {n}
```

## Prerequisites

- `feature.design.md` exists; `stages["planning.architecture"].review.status` is `complete` (preferred)
- Valid development branch
- For phase N > 1: `stages.implementation.phases["{n-1}"].learnings.status === "complete"` (soft)

## Phase number handling

Use the argument if given; else `stages.implementation.current_phase + 1`; default `1`; ask if
ambiguous.

## Execution steps

### Step 0: Ask clarifying questions (minimum 5)

Phase scope boundary vs the next; prerequisites and cross-phase dependencies; task granularity
(0.5–4h); existing conventions of this package's language/framework to follow; exit criteria.

### Step 1: Resume session and soft-check

Find the session whose `stages["planning.architecture"].status` is `drafted` or later (most recent
`updated_at`). If architecture review is not `complete`, warn and ask; on continue, append a
`deviations` entry (`from_stage: planning.architecture`, `to_stage: implementation`). If
architecture is `not_started`, refuse and point to `/sdk-thonnas-plan-arch`. For N > 1, warn (soft)
if the previous phase's learnings are not applied and suggest `/sdk-thonnas-apply-learnings {n-1}`.

### Step 2: Load context

1. `feature.md` (AC references) and `feature.design.md` — extract **only** the requested phase, plus
   the Strategy Decision Table, the contract injection map, config/secrets table and packaging
   layout.
2. Draft guidance: aggregate
   `.thonnas/libs/sdlc-thonnas/generated/rules/aggregates/planning.tasks.draft.aggregate.md` if
   present, else each installed package's `sdlc/planning.tasks.draft.md`.
   **Strategy rules hook:** apply `strategy--*` rules whose banner lists the equivalent sdlc stage
   `plan-tasks` (or `all`).
3. Previous phase learnings `phases/phase-{n-1}/learnings.md` (N > 1).
4. Verification guidance: each installed package's `sdlc/coding.verify.md` relevant to
   this package's language/framework, and the package's own run-tests notes.

### Step 3: Update lifecycle state (start)

Read the full `lifecycle.json`. First call: create `stages.implementation` = `{ "status":
"in_progress", "started_at", "current_phase": n, "total_phases": {from design}, "phases": {} }`.
Always set `stage.current = "implementation"`, `stage.current_phase = n`, `stage.current_step =
"task_planning"`, `stages.implementation.current_phase = n`, and initialise
`stages.implementation.phases["{n}"]`:

```json
{
  "task_planning": { "status": "in_progress", "started_at": "{ISO}", "task_file_path": "",
                     "review": { "status": "not_started" } },
  "coding": { "status": "not_started", "review": { "status": "not_started" } },
  "verification": { "status": "not_started" },
  "learnings": { "status": "not_started" }
}
```

Append history `{ …, "stage": "implementation", "phase": n, "step": "task_planning", "command":
"sdk-thonnas-plan-tasks", "action": "tasks_generation_started", "actor": "chat" }`.

### Step 4: Generate `phases/phase-{n}/tasks.md`

Only the requested phase. Each task is a mandatory checkbox line:

```
- [ ] T-{n}.{seq}: {Description} — File: {path} — Addresses: {ACs} — Strategy: {strategy.key} — Guideline: {IDs} — Est: {hours}h
```

Contents: header with links to `feature.md` / `feature.design.md`; overview; related files; tasks
grouped by area (strategy implementation, contract injection, config/secrets, packaging/thonnas-*
files, docs/prompts, tests); summary with total effort, exit criteria, dependencies.

Task-planning shall statements:
- Every task shall cite the ACs it satisfies, the strategy it implements (or `N/A` for packaging/docs),
  and the guideline IDs it fulfils; effort 0.5–4h (split larger tasks).
- Every unit in the **contract injection map** shall be covered by tasks that wire the logger,
  metrics and dynamic-params contracts into that unit — never as a single "add logging" task — and by
  tasks that register the metrics and dynamic-param manifest entries.
- DEFINE-NEW strategies shall have tasks for the TypeScript contract, per-language code generation,
  the strategy doc (`spec/strategies/docs/{key}.md`), noop implementation and the
  when-to-use/not-to-use notes.
- Discovery metadata files (`project/docs/package-meta/*`, D-01..D-10) due in this phase shall have
  explicit tasks, including the pack allow-list entry and the `--preview-search` review.
- Packaging/doc deliverables due in this phase (design sections 10 and 11) shall have explicit tasks:
  thonnas-* files, gitignore, scripts, noop-report script (C/M), AI overview doc + strategy-doc index,
  per-strategy docs, thonnas prompts, README, manual setup steps, labeled examples.
- Test tasks shall target > 90% coverage and journey/`@usecase` coverage.
- Size: target 300–600 lines, max 800; larger phases split into sub-phases (`phase-2a/`, `phase-2b/`)
  with the rationale.
- **Journey `owned_paths` awareness:** if a task's file lies inside a package-scoped journey's
  `owned_paths` (from the package's `thonnas-journeys.json`), append `— touches journey <id>; add or
  update a @usecase <Name> annotation matching one of its use_case_ids`. If that journey has no e2e
  spec at its convention path (`{unit.path}/test/e2e/journeys/{journey.id}.e2e.sh`; check with
  `thonnas journeys validate`'s `missing-e2e` finding), add a second task to author it and run it with
  `thonnas test e2e --only <journey.id>`. Only package-scoped journeys count; do not plan work for
  project-scoped journeys.

### Step 5: Generate `phases/phase-{n}/tasks.verify.md`

Pre-ordered, static before runtime, for the package under development:

```markdown
# Phase {N} Verification Tasks
**Feature:** {FEAT-ID}  **Implementation tasks:** [tasks.md](./tasks.md)  **Design:** [feature.design.md](../../feature.design.md)

## Package: {key} ({kind})
### Static checks
#### V-{n}.{seq}: {check}
**Verification type:** build | unit-test | lint | coverage | schema | secret-scan | docs
**Guideline:** {IDs}   **Acceptance Criteria:** {AC-X.Y} (if AC-linked)
**Command:** `{exact shell command}`
**Expected result:** {…}
**Status:** - [ ] Not verified
### Runtime checks
#### V-{n}.{seq}: {check}   (start/health, integration, e2e journey, cicd/deploy per env, multi-instance, custom name)
…
```

Rules: IDs `V-{n}.{seq}`; each task has an exact command and expected result; at least one check per
AC in the phase; a `Guideline:` field wherever a catalog item is verified (coverage > 90%, thonnas-*
schema validity, env/secret reference scan, noop-report script, per-kind items due this phase);
journey e2e checks `thonnas test e2e --only {journey.id}` for each package journey touched; runtime
checks appear only when the package has a runtime.

### Step 6: Update lifecycle state (complete) and checkpoint

Set `stages.implementation.phases["{n}"].task_planning.status = "drafted"`, `task_file_path`,
`verification.verify_task_file_path`, `updated_at`; history `{ …, "command":
"sdk-thonnas-plan-tasks", "action": "tasks_generated", "actor": "chat" }`. Then make a git checkpoint
commit (`docs: add phase {n} tasks after sdk-thonnas-plan-tasks`) on an allowed branch, or note that
there was nothing to commit.

### Step 7: Instruct user

```
✅ Task files generated for Phase {n}: tasks.md, tasks.verify.md
📋 {count} implementation tasks, {vcount} verification checks, {hours}h; ACs covered; guideline IDs covered
🚀 Next: `/sdk-thonnas-plan-tasks-review {n}`
```

## What this command does NOT do

- ❌ Generate tasks for all phases (only phase {n}) or write implementation code
- ❌ Run reviews or advance stages automatically
- ❌ Accept tasks without AC linkage, effort estimates or strategy/guideline traceability
- ❌ Invent tasks outside the design (propose design changes via review/learnings instead)
