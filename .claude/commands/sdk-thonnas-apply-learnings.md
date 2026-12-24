---
description: >-
  Capture phase learnings, update the design for the next phase, and fold
  durable improvements into the package's own prompts and docs
---
# /sdk-thonnas-apply-learnings {n} — Learnings (per phase)

Capture what was learned in Phase {n}, update `feature.design.md` for the next phase, and — because
you are the **author** of the package in a writable repo — apply durable lessons directly to the
package's own AI prompts and docs so the next project that installs it benefits. (The sdlc
consumer/author split collapses here: there is no installed-package restriction on your own source.)

## Workflow position

```
/sdk-thonnas-verify {n} → [/sdk-thonnas-apply-learnings {n}] ←── YOU ARE HERE
        ↓
/sdk-thonnas-plan-tasks {n+1} → … (repeat), or publish with /component-build-publish,
/module-build-publish or /lib-build-publish after the final phase
```

## Prerequisites

- `stages.implementation.phases["{n}"].verification.status === "passed"` (preferred)
- `phases/phase-{n}/tasks.md`, `changes/`, `reviews/coding/` and `verification-results.md` exist when
  the corresponding steps ran

Phase number: argument, else `stages.implementation.current_phase`, else ask.

## Soft enforcement check

If verification is not `passed`, warn and ask (log a deviation on continue):
- `failed` — proceeding is recommended: learnings capture what went wrong.
- `blocked` — strongly recommend resolving blockers and re-running `/sdk-thonnas-verify {n}` first;
  blocked checks mean code was never tested for those scenarios.
- not run — suggest `/sdk-thonnas-verify {n}`.

## Execution steps

### Step 1: Resume session
Find the session with `stages.implementation.phases["{n}"]`; confirm coding is review-complete (or a
deviation was acknowledged).

### Step 2: Load phase context
Read `tasks.md` (completion rate, split/merged/skipped tasks), `changes/*.change.md`,
`reviews/coding/` (findings applied vs deferred, recurring patterns), `verification-results.md` (pass/
fail/blocked counts, fix cycles, guideline gate results), `feature.design.md` (remaining phases, Phase
N+1 scope, Strategy Decision Table, contract injection map), and the learnings prompts under
installed packages' `sdlc/learnings.draft.md` and
`learnings.prompt-improvements.md` if present.

### Step 3: Write `phases/phase-{n}/learnings.md`
Header (feature, session, completed time); summary (tasks X/Y, estimated vs actual effort, review
findings applied/deferred, packages affected); effort analysis table; numbered learnings
(`L-{next}` continuing the cumulative sequence) each with **Discovery**, **What we learned**,
**Validation**, **Impact on next phase**; design update proposals; recommendations.

Cover: planned vs actual; estimate accuracy; technical discoveries; **strategy accuracy** (did the
chosen existing strategy fit, or does a gap argue for extending/defining one); **contract injection
gaps** (log/metric/param points that proved missing or noisy, params worth exposing for A/B);
guideline gates that failed first time and why; anti-patterns; concrete adjustments for the next
phase.

### Step 4: Apply learnings to `feature.design.md`
Skip if this is the final phase. Otherwise: find the Phase N+1 section; write one proposal per
impactful learning (`Target`, `Current text`, `Proposed change`, `Rationale: L-{M}`); show all to the
user and offer **[A]** accept all, **[R]** review each, **[S]** skip; apply accepted updates and mark
them `(Updated from Phase {n} learnings — see phases/phase-{n}/learnings.md)`; confirm the Phase N+1
section is coherent and self-contained. Never apply design updates without user confirmation and
never modify completed phases.

### Step 5: Append to cumulative learnings
Append key insights to `sessions/phase-learnings.md` in the same format, continuing the L-number
sequence.

### Step 6: Fold durable lessons into the package itself
For each lesson that would help the next AI or developer working with **this package** — a missed
convention, a recurring review finding, a troubleshooting recipe, a better example — propose the
exact edit to the package's own `sdlc/*.md`, `.rulesync/rules/*`, strategy docs
(`S-04` when-to-use notes), AI overview doc or README (G-08..G-13). Show the edits, get approval, apply
them in this repo, and note each under `phases/phase-{n}/prompt-improvements.md` (short list of what
changed and why). Lessons aimed at **other, installed packages** (including `sdk-thonnas` itself or a
contract lib) shall not be edited here: write them as entries in
`sessions/prompt-improvement-queue/{featureId}-phase-{n}-{timestamp}.md` for the upstream owner to
pick up, and tell the user the queue path.

If real use showed the package was not surfaced for a need it serves, or was surfaced for one it
does not, update `project/docs/package-meta/` (alternate wordings, synonyms, do-not-use-when, search
queries) as part of this step (D-10).

Remember the examples rule: any example added to prompts shall be labeled reference-only (G-11).

### Step 7: Update lifecycle
Set `stages.implementation.phases["{n}"].learnings` = `{ "status": "complete", "completed_at",
"design_updates_applied": true|false, "learnings_file_path", "prompt_improvements_path" (when
written) }`, `updated_at`; history `{ …, "stage": "implementation", "phase": n, "step": "learnings",
"command": "sdk-thonnas-apply-learnings", "action": "learnings_complete", "actor": "chat",
"design_updated": bool }`. If `n === total_phases`, set `stages.implementation.status = "complete"`.

### Step 8: Instruct user

```
✅ Phase {n} learnings captured
📋 {count} learnings; {a}/{b} design proposals applied; {c} package prompt/doc edits; {d} queued for upstream
📁 phases/phase-{n}/learnings.md, sessions/phase-learnings.md, feature.design.md
🚀 Next: `/sdk-thonnas-plan-tasks {n+1}` — or, after the final phase, publish the package with
   `/component-build-publish`, `/module-build-publish` or `/lib-build-publish`
```

## What this command does NOT do

- ❌ Run reviews, implement code, generate tasks, or advance phases automatically
- ❌ Apply design or package-prompt edits without user confirmation
- ❌ Modify completed phases in the design doc
- ❌ Edit installed packages' prompts or rules (queue them for their owners instead)
- ❌ Skip learnings because everything passed
