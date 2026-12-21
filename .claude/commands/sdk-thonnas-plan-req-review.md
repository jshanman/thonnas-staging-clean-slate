---
description: >-
  Review the package requirements document (feature.md) against thonnas package
  guidelines
---
# /sdk-thonnas-plan-req-review — Requirements review

Review `feature.md` for the package being built, inline in this chat, against the package guideline
catalog (`.rulesync/rules/sdk-thonnas-package-guidelines.md`) and every installed package's
`sdlc/planning.requirements.review.md`.

## Workflow position

```
/sdk-thonnas-plan-req → [/sdk-thonnas-plan-req-review] ←── YOU ARE HERE → /sdk-thonnas-plan-arch
```

## Prerequisites

- `feature.md` exists in the session folder
- `lifecycle.json` shows `stages["planning.requirements"].status: "drafted"`

## Soft enforcement check

Read `lifecycle.json`. If `stages["planning.requirements"].status` is not `drafted`, warn that the
review may be based on incomplete requirements and ask whether to continue; if the user continues,
append to `deviations`:
`{ "timestamp", "from_stage": "planning.requirements", "to_stage": "planning.requirements",
"expected_status": "drafted", "actual_status": "{x}", "user_acknowledged": true }`.

## Execution steps

### A. Mark review started

Read `lifecycle.json`, then write the complete file with: `updated_at`;
`stages["planning.requirements"].review.status = "in_progress"` and `review.started_at`; a history
entry `{ …, "command": "sdk-thonnas-plan-req-review", "action": "review_triggered", "actor": "chat" }`.

### B. Run the review (inline)

1. Gather review sources: this command's checklist below; installed packages'
   `sdlc/planning.requirements.review.md` (or, if present, the aggregate
   `.thonnas/libs/sdlc-thonnas/generated/rules/aggregates/planning.requirements.review.aggregate.md`).
   **Strategy rules hook:** apply every aggregated rule file named `strategy--*` whose `Strategy rule:`
   banner lists the equivalent sdlc stage `plan-req-review` (or `all`).
2. Review `feature.md` against the checklist, writing artifacts under `reviews/planning.requirements/`:
   - one markdown artifact per review source with findings (severity: Critical / Important /
     Nice-to-have)
   - `review-summary.md` (counts, pass/fail, findings by severity)
   - `apply-reviews.tasks.md` (one task per review with findings; "No Action Needed" for passes)
3. Set `review.status = "artifacts_ready"`.

#### Requirements review checklist — the requirements document shall…

**All kinds**
- [ ] State the package kind (and, for components, whether modules are supported with module path and
      wiring files — C-04), the key/name, and consistent identity in the Package Identity table.
- [ ] Contain a Discovery Statement a project's plan-arch can match to a use case or strategy
      (capability, strategy keys, when to use, when NOT to).
- [ ] Describe **only** the package's own behaviour: no journeys, actors or stories for the
      marketplace/publisher project or for a consuming application project. Flag any such journey as
      Critical. Journeys shall be unit-scoped (component/module/lib), never project-scoped, with
      `owned_paths` in package source.
- [ ] Reference real actors (A-N) per story; journeys reference real `US-N`; priorities by value only;
      stories INVEST-shaped with testable ACs.
- [ ] Require use of thonnas contracts via DI for side effects and strategies the package does not own,
      with no duplicate custom implementations of anything that already has a strategy + contract
      (G-01 for C/M).
- [ ] Require env vars/secrets via thonnas config/secrets conventions with correct prefix and
      `clonedTo` for mandated names, exports per implemented strategies, no dangling references
      (G-03, G-04, G-05).
- [ ] Forbid hard-coded secrets and avoid user-provided secrets that a script can generate/retrieve
      (G-06, G-07).
- [ ] Require > 90% coverage, journey coverage (+ `@usecase` for C/M), automated cicd/deploy-per-env
      test, security review and malware scan (G-21, G-23, G-24, G-25).
- [ ] Require deliverables: AI overview doc + strategy-doc index, per-strategy AI docs, thonnas
      prompts per sdlc phase, README, manual setup steps (G-08, G-09, G-10, G-12, G-13).
- [ ] Require local run with seeded example data if needed (G-22) and repo-root thonnas project with
      publishing cicd (G-15).
- [ ] Require logger, metrics and dynamic-params contract injection, name the metrics and tunable
      params (G-26).
- [ ] Include a Package Guideline Requirements table covering every applicable ID, with "N/A —
      reason" for the rest.

**Component:** component-agnostic (C-01); no module-package dependencies (C-02); lib-vs-component
decision recorded (C-03); aggregation of module native deps without carrying them (C-05); cicd lib
(C-06); infra for 5 envs with minimal resources (C-07); docker-compose with `infra-docker` (C-08);
custom folder name and multi-instance (C-09, C-10); noop-report script (G-20); examples labeled and
reference-only (G-11).

**Discovery metadata (D-01..D-10):** use cases, journeys and actors each carry alternate wordings
or names that are genuine paraphrases (no stuffing); coverage claims are honest; a "do not use
when" list names alternatives; ids are consistent with journeys and `@usecase`; and a
search-queries set (≥ 3 match, ≥ 2 near-miss) is planned.

**Component long-term value:** extension points, framework-owned files, semver/deprecation policy,
changelog and upgrade test (C-11); discovery metadata, when-to-use fields, package-scoped journeys
(C-12); conformance script wiring (C-13); clean-slate packed-artifact test (C-14); contract
noop/recording tests (C-15); license/SBOM/provenance/security contact (C-16); egress declaration
(C-17); secure-by-default list (C-18); operability and fail-fast config (C-19); metrics/params
manifest (C-20); data ownership (C-21); infra apply/destroy hygiene (C-22); `component_type` profile
(C-23); cross-platform idempotent scripts (C-24, C-25); README sync (C-26); strategy stage rules
(C-27); prompt golden path (C-28). Authz is not required — do not flag its absence.

**Module:** multi-language/multi-component code paths (M-01); native dependency fragment (M-02);
multi-instance-safe install (M-03); no hard dependency on provider components (G-01); noop-report
script (G-20); examples labeled and reference-only (G-11).

**Module long-term value:** host compatibility and version ranges (M-04); wiring, blast radius and
round trip (M-05); namespacing (M-06); gate (M-07); data ownership (M-08); collision tests (M-09);
module dependencies (M-10); degradation (M-11); public surface (M-12); business metrics (M-13);
footprint (M-14); naming (M-15); parity (M-16); reference host (M-17); extension points and the
architecture-review prompt (M-18); carried-over component rules (M-19); discovery emphasis
(M-20).

**Lib:** layout `{repo}/lib` under a project root (L-01); profile declared (L-02); public surface and
semver policy (L-04); namespacing (L-05); dependency discipline (L-06); profile gates instead of line
coverage (G-21, L-07..L-09, L-12); declared outputs (L-10); doctor and platforms (L-11); AI-context
budget (L-13); lib discovery emphasis (L-16); generated files location (G-16); per-stage sdlc
guideline files (G-10).

**Strategy:** taxonomy-aligned key (S-01); TS interface as contract source of truth with codegen
(S-02); declared config/secret names and value formats (S-03); when-to-use / not-to-use notes (S-04).

4. **Do not invent findings.** If every item passes, mark the review passed.

### C. Apply findings (in this chat)

For each task in `apply-reviews.tasks.md` with findings: read the artifact, apply the fixes to
`feature.md`, mark the task done. Skip "No Action Needed" tasks.

### D. Changes log

Write `changes/planning.requirements.changes.md`: summary counts, per-source findings with the action
taken and location, and the list of reviews that passed with no changes.

### E. Update lifecycle state

Read `lifecycle.json`, then write the complete file with `updated_at`;
`stages["planning.requirements"].review.status = "complete"`, `completed_at`, `artifacts_count`;
history `{ …, "command": "sdk-thonnas-plan-req-review", "action": "review_applied", "actor": "chat" }`.

### F. Instruct user

```
✅ Requirements review complete — {Y} findings addressed, {Z} passed with no changes
📁 reviews/planning.requirements/review-summary.md, changes/planning.requirements.changes.md
🚀 Next: run `/sdk-thonnas-plan-arch`
```

If critical findings were left unaddressed, list them and note that architecture may be based on
incomplete requirements; the human decides whether to proceed.

## What this command does NOT do

- ❌ Generate architecture or tasks
- ❌ Proceed to the next stage automatically
- ❌ Block progress on critical findings (the human decides)
- ❌ Invent findings when the review passes
