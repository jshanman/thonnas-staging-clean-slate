---
description: >-
  Review the package architecture design (feature.design.md) — strategy
  resolution, contract injection and guideline compliance
---
# /sdk-thonnas-plan-arch-review — Architecture review (single pass)

Review `feature.design.md` inline in this chat. Unlike the project-side flow there is one pass only:
no install-dependencies step and no second pass.

## Workflow position

```
/sdk-thonnas-plan-arch → [/sdk-thonnas-plan-arch-review] ←── YOU ARE HERE → /sdk-thonnas-plan-tasks {n}
```

## Prerequisites

- `feature.design.md` exists in the session folder
- `lifecycle.json`: `stages["planning.architecture"].status === "drafted"`

## Soft enforcement check

If status is not `drafted`: warn that the review may be based on a missing/incomplete design, ask
whether to continue, and on yes append a `deviations` entry (`from_stage` and `to_stage`
`planning.architecture`, `expected_status: drafted`, `actual_status`, `user_acknowledged: true`).

## Execution steps

### A. Mark review started

Read the full `lifecycle.json`, write back with `updated_at`;
`stages["planning.architecture"].review.status = "in_progress"`, `review.started_at`; history
`{ …, "stage": "planning.architecture", "command": "sdk-thonnas-plan-arch-review", "action":
"review_triggered", "actor": "chat" }`.

### B. Run the review

1. Review sources: this checklist; installed packages' `sdlc/planning.architecture.review.md`
   (or the aggregate `…/generated/rules/aggregates/planning.architecture.review.aggregate.md` if
   present). **Strategy rules hook:** apply `strategy--*` aggregated rules whose banner lists the
   equivalent sdlc stage `plan-arch-review` (or `all`).
2. Re-read local strategy docs and contract docs cited by the design so findings are evidence-based.
3. Write `reviews/planning.architecture/`: per-source artifacts, `review-summary.md`,
   `apply-reviews.tasks.md` (as in the requirements review). Severity: Critical / Important /
   Nice-to-have. Set `review.status = "artifacts_ready"`.

#### Architecture review checklist — the design shall…

**Strategy resolution (highest weight)**
- [ ] Give every capability in `feature.md` exactly one decision (IMPLEMENT-EXISTING /
      EXTEND-EXISTING / DEFINE-NEW) with a Strategy Decision Table row and doc evidence.
- [ ] Show that existing strategies were searched in the capability's namespace and adjacent ones, and
      that each rejected candidate has a concrete reason. **Critical** if a DEFINE-NEW duplicates an
      existing strategy's intent, or if a strategy was chosen without reading its doc.
- [ ] For every DEFINE-NEW/EXTEND-EXISTING strategy define: taxonomy-aligned key (S-01); TypeScript
      interface as contract source of truth with a code-generation plan per other language (S-02);
      config/secret names and value formats (S-03); when-to-use / not-to-use AI notes (S-04).
- [ ] Declare consistent `implemented_strategies` and `requires_strategies`, matching Stage B.
- [ ] Export env vars and secrets as the implemented strategies require (G-05).

**Contract injection (highest weight)**
- [ ] Contain a contract injection map covering every unit of runtime behaviour with logger, metrics
      and dynamic-params entries, or a one-line `N/A` reason (G-26). **Critical** if any I/O boundary,
      error path or strategy method is missing.
- [ ] State the injection profile and cover every U and D injectable of that profile (G-27); no decision
      is injected through both flags and params (G-28); config is read through one typed, validated
      object (G-29); gap contracts follow G-30; context is restored on every async boundary.
- [ ] Make every tunable constant a dynamic param with default, scope and manifest entry.
- [ ] Use only contract interfaces (and noops) — flag any design of logger/metrics/params backends.
- [ ] Show where each contract is bound and injected; list the language contract libs as dependencies
      (G-02 for components).
- [ ] Use thonnas contracts via DI for every other side effect and unowned strategy; flag duplicate
      custom implementations of anything that has a strategy + contract (G-01).

**Config, secrets and packaging**
- [ ] Env vars/secrets: prefix-compliant, owned, `clonedTo` for mandated names, none dangling or
      orphaned, no hard-coded or needlessly user-provided secrets (G-03, G-04, G-06, G-07).
- [ ] All applicable thonnas-* files conform to the min CLI version shapes (G-14); generated dirs,
      gitignore, scripts and helper-script locations are correct for the kind (G-16..G-19); noop-report
      script planned for C/M (G-20); repo-root thonnas project with publishing cicd (G-15).
- [ ] Component: agnostic (C-01); no module-package dependencies (C-02); lib-vs-component justified
      (C-03); module support/wiring stated (C-04); native-dependency aggregation mechanism and a root
      native file free of module deps (C-05); cicd lib (C-06); five-env infra with minimal resources
      (C-07); docker-compose for `infra-docker` (C-08); custom folder name and multi-instance (C-09,
      C-10).
- [ ] Component long-term value: design covers C-11 (extension points, deprecation aliases, upgrade
      test), C-12 (discovery fields, journeys), C-13 (conformance wiring), C-14 (clean-slate packed
      install), C-15 (contract tests), C-16 (license/SBOM/provenance), C-17 (egress), C-18 (secure
      defaults), C-19 (operability), C-20 (manifest), C-21 (data), C-22 (infra hygiene), C-23
      (profile), C-24/C-25 (scripts), C-26 (README sync), C-27 (strategy rules), C-28 (prompt golden
      path). Do not flag missing authz.
- [ ] Module: multi-language/multi-component code paths (M-01); native-dependency fragment in the
      host's expected format (M-02); multi-instance safe (M-03); no hard dependency on provider
      components (G-01).
- [ ] Module long-term value: design covers M-04 (host ranges and matrix), M-05 (wiring, blast radius,
      round trip), M-06 (namespacing), M-07 (gate), M-08 (data), M-09 (collision tests), M-10 (module
      dependencies), M-11 (degradation), M-12 (public surface), M-13 (business metrics), M-14
      (footprint), M-15 (naming), M-16 (parity), M-17 (reference host), M-18 (extension points and
      prompt), M-19 (carried-over rules), M-20 (discovery emphasis).
- [ ] Lib: layout `{repo}/lib` under a project root (L-01); profile declared and its gates named (L-02);
      exported assets listed with consumers (L-03); public surface, semver and deprecation (L-04);
      namespacing and collision test (L-05); dependency discipline (L-06); asset validation (L-07);
      per profile: strategy/contract machinery (L-08), tooling supply chain and script conventions
      (L-09), declared outputs with `--check` (L-10), doctor and platforms (L-11), plugin API and
      secret inputs (L-12), AI-context budget (L-13), tested recipes (L-14), golden path (L-15),
      discovery emphasis (L-16), lifecycle (L-17), carried-over rules (L-18); generated files at
      `/.thonnas/libs/{lib-name}/generated`.

**Docs, tests, scope**
- [ ] Plan the AI overview doc + strategy-doc index, per-strategy AI docs, thonnas prompts per sdlc
      phase, README and manual setup steps; label examples as reference-only (G-08..G-13, S-04).
- [ ] Discovery metadata planned per D-01..D-10: files, id map, alternate wordings/synonyms/actor
      names, honest coverage, do-not-use-when alternatives, search-queries set, pack inclusion.
- [ ] Testing strategy meets > 90% coverage, journey/`@usecase` coverage, cicd per-environment test,
      custom-name and multi-instance tests, security + malware scans (G-21, G-23..G-25).
- [ ] Journeys referenced are package-scoped; nothing designs or tests the publisher project itself.
- [ ] Implementation phases trace to stories/ACs; no scope beyond `feature.md` without
      justification (scope-creep check); required sections 1–22 complete.
- [ ] Place each responsibility in the package/module that owns it (no feature code stuffed into
      unrelated modules).

4. **Do not invent findings.**

### C. Apply findings (in this chat)

For each task with findings: read the artifact, apply to `feature.design.md`, mark done. Apply
changes within the chat so they are tracked by the IDE.

### D. Changes log and lifecycle

Write `changes/planning.architecture.changes.md` (summary, per-source changes with the section
affected, reviews passed). Then read the full `lifecycle.json` and write back with `updated_at`;
`stages["planning.architecture"].review` = `{ "status": "complete", "completed_at", "artifacts_count",
"passes_completed": 1 }`; history `{ …, "command": "sdk-thonnas-plan-arch-review", "action":
"review_applied", "actor": "chat" }`.

### E. Git checkpoint

On an allowed branch, create a commit such as `docs: approve package architecture after
sdk-thonnas-plan-arch-review` containing `feature.design.md`, `lifecycle.json` and this session's
review/changes artifacts. Skip if nothing changed. Never commit on `main`/`dev`; do not push unless
asked.

### F. Instruct user

```
✅ Architecture review complete — {Y} findings addressed, {Z} passed
📁 reviews/planning.architecture/review-summary.md, changes/planning.architecture.changes.md
🚀 Next: run `/sdk-thonnas-plan-tasks 1`
```

List any unaddressed critical findings and warn tasks may inherit them.

## What this command does NOT do

- ❌ Generate task breakdowns
- ❌ Proceed to the next stage automatically
- ❌ Block progress on critical findings (human decides)
- ❌ Invent findings when reviews pass
- ❌ Accept designs that stuff feature code into unrelated modules or hard-code other components
