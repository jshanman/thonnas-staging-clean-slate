---
description: Review the task files for one phase of a published thonnas package
---
# /sdk-thonnas-plan-tasks-review {n} — Task review (per phase)

Review `phases/phase-{n}/tasks.md` and `tasks.verify.md` inline in this chat.

## Workflow position

```
/sdk-thonnas-plan-tasks {n} → [/sdk-thonnas-plan-tasks-review {n}] ←── YOU ARE HERE → /sdk-thonnas-code-it {n}
```

## Prerequisites

- Both task files exist
- `stages.implementation.phases["{n}"].task_planning.status === "drafted"`; if not, warn, ask, and on
  continue append a `deviations` entry

Phase number: argument, else `stages.implementation.current_phase`, else ask.

## Execution steps

### A. Mark review started
Read the full `lifecycle.json`; set `task_planning.review.status = "in_progress"`, `started_at`,
`updated_at`; history `{ …, "stage": "implementation", "phase": n, "step": "task_planning",
"command": "sdk-thonnas-plan-tasks-review", "action": "review_triggered", "actor": "chat" }`.

### B. Run the review
Sources: this checklist; installed packages' `sdlc/planning.tasks.review.md` (or the
aggregate under `.thonnas/libs/sdlc-thonnas/generated/rules/aggregates/` if present). **Strategy
rules hook:** apply `strategy--*` rules whose banner lists the equivalent sdlc stage
`plan-tasks-review` (or `all`).

Write `phases/phase-{n}/reviews/task_planning/` artifacts, `review-summary.md`,
`apply-reviews.tasks.md`; set `review.status = "artifacts_ready"`.

Checklist — the task files shall:
- [ ] Cover every story/AC assigned to this phase; each AC has an implementation task and at least one
      verification task.
- [ ] Trace each task to a strategy (or `N/A` for packaging/docs) and to guideline IDs; DEFINE-NEW
      strategies have contract, codegen, doc, noop and notes tasks.
- [ ] Cover every contract-injection-map unit in this phase with logger, metrics and dynamic-params
      wiring tasks plus manifest registration — not one blanket task.
- [ ] Include the packaging/doc deliverables due this phase (thonnas-* files, gitignore, scripts,
      noop-report script for C/M, AI overview + strategy-doc index, per-strategy docs, thonnas
      prompts, README, manual setup steps, labeled examples).
- [ ] Contain tests for > 90% coverage and package-journey/`@usecase` coverage; contain only
      package-scoped journeys.
- [ ] Use checkbox format `- [ ] T-{n}.{seq}` with file path, ACs, effort (0.5–4h) and respect the
      size limits; keep phase boundaries as designed.
- [ ] Respect ownership (component agnostic; module has no hard dependency on provider components;
      lib assets under `{repo}/lib`; tasks exist for the public-surface snapshot, collision test and
      profile gates, L-04, L-05, L-02).
- [ ] Order `tasks.verify.md` static before runtime, with exact commands and expected results, and
      include gates for coverage, thonnas-* schema validity, env/secret reference scan, noop-report
      script, cicd/per-environment deploy test, custom-name and multi-instance tests where due.

Do not invent findings.

### C. Apply findings, changes log, lifecycle
Apply fixes to the task files in this chat; write
`changes/phase-{n}.planning.tasks.changes.md`; set `task_planning.status = "review_complete"`,
`review.status = "complete"`, `completed_at`, `artifacts_count`; history `action: "review_applied"`,
`command: "sdk-thonnas-plan-tasks-review"`.

### D. Instruct user

```
✅ Task review complete for Phase {n} — {Y} findings addressed, {Z} passed
🚀 Next: `/sdk-thonnas-code-it {n}`
```

## What this command does NOT do

- ❌ Implement code or proceed automatically
- ❌ Block on critical findings (human decides) or invent findings

