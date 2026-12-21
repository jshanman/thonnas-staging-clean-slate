---
description: >-
  Review the code changes of one phase of a published thonnas package against
  strategy, contract and guideline rules
---
# /sdk-thonnas-code-review {n} — Code review (per phase)

Review the change artifacts from `/sdk-thonnas-code-it {n}` inline in this chat, applying the package
guideline catalog (`.rulesync/rules/sdk-thonnas-package-guidelines.md`) and installed language/
framework review rules.

## Workflow position

```
/sdk-thonnas-code-it {n} → [/sdk-thonnas-code-review {n}] ←── YOU ARE HERE → /sdk-thonnas-verify {n}
```

## Prerequisites

- `phases/phase-{n}/changes/review-changes.tasks.md` exists
- `phases/phase-{n}/coding.status === "implementation_complete"`; else warn, ask, log a deviation on
  continue; if `not_started`, refuse and point to `/sdk-thonnas-code-it {n}`

Phase number: argument, else `stages.implementation.current_phase`, else ask.

## Execution steps

### Step 1: Load change context

Read the review manifest and every `*.change.md` it lists. Review **change artifacts** (10–30 line
key-code snippets) rather than whole source files to keep context focused; open full files only to
confirm a specific finding.

### Step 2: Mark review started

Read the full `lifecycle.json`; set `coding.review.status = "in_progress"`, `started_at`,
`stage.current_step = "coding"`, `updated_at`; history `{ …, "stage": "implementation", "phase": n,
"step": "coding", "command": "sdk-thonnas-code-review", "action": "review_triggered", "actor": "chat" }`.

### Step 3: Run the review

Sources: the checklist below; installed packages' `sdlc/coding.review.md` (language/
framework code-review rules) or the aggregate
`.thonnas/libs/sdlc-thonnas/generated/rules/aggregates/coding.review.aggregate.md` if present.
**Strategy rules hook:** apply `strategy--*` rules whose banner lists the equivalent sdlc stage
`code-review` (or `all`).

Write `phases/phase-{n}/reviews/coding/` artifacts, `review-summary.md`, `apply-reviews.tasks.md`.
Severity: Critical / Important / Nice-to-have.

#### Code review checklist — the code and files shall…

**Strategy implementation** — implement the declared strategy interface with matching method names
and argument signatures; non-TypeScript code shall match what code generation from the TypeScript
contract produces (S-02); config/secret names and value formats shall match the strategy (S-03); a
new strategy shall have a taxonomy-aligned key, doc and when-to-use/not-to-use notes (S-01, S-04).

**Contracts and observability** (G-01, G-02, G-26..G-30)
- [ ] Logger, metrics and dynamic-params contracts are injected (not imported as concrete
      implementations or globals) in every unit the injection map lists; logs, metrics and dynamic
      params at the planned points. **Critical** if an I/O boundary, error path or strategy method
      lacks them.
- [ ] Tunable constants are dynamic params with declared defaults; the resolved value is logged;
      metric names are package-prefixed with consistent labels; no secrets or personal data in logs.
- [ ] No custom duplicate implementation of anything with a thonnas strategy + contract; no hard
      dependency on a provider component (module) or on other components beyond true dependencies
      (component, C-01); component code does not depend on module packages (C-02); `[C]` ships
      noop contract implementations and imports the contract lib for its language (G-02).
- [ ] No logger/metrics/dynamic-params backend or exporter implemented in the package.

**Config and secrets** (G-03, G-04, G-05, G-06, G-07)
- [ ] Every env var read is declared in `thonnas-config.json` (imports/exports/infra derivations) with
      the component key / module key / lib name prefix, `clonedTo` for externally mandated names;
      no dangling or orphaned references in code, compose, scripts or docs.
- [ ] Every secret is declared per `thonnas-secrets.json` conventions with correct prefix/`clonedTo`;
      none hard-coded; none requested from the user when a script can generate/retrieve it.
- [ ] Env vars and secrets required by the implemented strategies are exported.

**Packaging and structure** (G-14..G-20, C-04..C-10, M-01..M-03, L-01)
- [ ] thonnas-* files conform to the min CLI version shapes; generated files only in the generated
      dir and gitignored; vendor dirs gitignored; setup/build/start/stop scripts only where needed;
      helper vs installed script locations correct per kind.
- [ ] `[C]` native package file has no module-installed dependencies and aggregation mechanism
      exists; `[M]` fragment native-dependency file in the host's format; `[C]` custom folder name
      and multi-instance safe; `[M]` multi-instance safe, multi-language code paths correct;
      `[L]` the repo root is a project package and all shipped assets live under `{repo}/lib` (L-01),
      `exported_assets` all exist and nothing unlisted ships (L-03).
- [ ] `[L]` **Lib long-term value** (L-02, L-04..L-18): profile declared; `docs/public-surface.json`
      present with no drift and no removed or renamed entries within a major (L-04); names carry the
      lib key prefix or are declared canonical (L-05); dependencies are ranges, acyclic, no
      components or modules (L-06); frontmatter, links, JSON and script hygiene valid (L-07); strategy
      specs and docs, contract noop, recording double and conformance kit, codegen drift check (L-08);
      tooling: no network postinstall, pinned least-privilege workflows, `--help`/`--dry-run`/`--json`,
      exit codes, no secret logging, `--check` drift mode (L-09, L-10); doctor, engines, CLI minimum
      (L-11); plugin API, runtime entry and secret input declarations (L-12); always-applied rules
      within the budget and justified (L-13); recipes tested (L-14); golden path (L-15).
- [ ] The noop-report script exists and lists strategies still on noop (C/M).
- [ ] cicd lib/root files publish the package; infra file covers local/development/beta/stage/
      production with minimal resources and docker-compose works with `infra-docker` (C).

**Component long-term value `[C]`** (C-11..C-28; do not require authz)
- [ ] Extension points and framework-owned files are declared and match the code; renamed/removed
      names keep a deprecated `clonedTo` alias and migration note; changelog entry exists (C-11).
- [ ] Manifest discovery fields, `when_to_use`/`when_not_to_use`, journeys and `use_case_ids`
      present (C-12); `thonnas.conformance` config and `scripts/test.conformance.sh` exist and no
      waiver lacks a reason (C-13).
- [ ] Noop and recording contract tests exist for each consumed contract; strategy conformance tests
      shipped for implemented strategies (C-15).
- [ ] License, lockfile, security contact present; declared `network_egress` matches every outbound
      call in the code; no undeclared telemetry (C-16, C-17).
- [ ] Secure defaults: non-root pinned container, no wildcard IAM, secure CORS/cookies, no
      secrets/PII in logs, input validated at boundaries (C-18).
- [ ] Health (readiness/liveness), graceful shutdown, fail-fast boot validation, timeouts/retries/
      backpressure/log level/kill switches as dynamic params (C-19); manifest of metrics and
      params matches code; correlation ids propagated (C-20).
- [ ] Migrations forward-compatible, seeds separate, no cross-component table access (C-21); infra
      idempotent/destroyable, tagged, instance-safe ports (C-22).
- [ ] Scripts: LF, shebang, portable, idempotent (C-24, C-25); README tables match config (C-26);
      strategy stage rules shipped where applicable (C-27).

**Module long-term value `[M]`** (M-04..M-20)
- [ ] Each unit has a wiring file confined to declared paths; no change outside the blast-radius
      allow-list; install/uninstall/reinstall leaves the host unchanged; data is not silently dropped
      (M-05).
- [ ] Names visible to the host or other instances (DI tokens, routes, topics, cache keys, tables,
      metrics, log fields) carry the module key (M-06); the gate param exists and is honoured (M-07).
- [ ] Storage goes only through strategy contracts; module data is namespaced; migrations safe (M-08).
- [ ] Config fragments stay under the module key; native fragments (not host manifests) are used
      and conflict-free (M-02, M-09); module dependencies justified (M-10).
- [ ] Noop/degraded paths behave as documented (M-11); public API/events match declared schemas;
      UI units use i18n and meet accessibility (M-12); business metrics match the catalog (M-13).
- [ ] Keys match across units and manifest, `tm-` naming (M-15); language ports share test vectors
      (M-16); extension points declared and the architecture-review prompt matches the code (M-18).

**Discovery metadata** (D-01..D-10): `project/docs/package-meta/` files exist, have no template
  placeholders, wordings are real paraphrases (no stuffing), coverage claims match the code and
  journeys, ids match `thonnas-journeys.json` and `@usecase` annotations, `Do not use when` names
  alternatives, and `--preview-search` output looks right.

**Docs, prompts, examples** (G-08..G-13, S-04)
- [ ] AI overview doc is concise and indexes every implemented strategy doc; per-strategy docs exist
      in the standard location/name/format and match the code; thonnas prompts exist for each sdlc
      phase with code review rules by language/framework and test-running notes; README concise and
      accurate; manual setup steps documented; examples labeled reference-only.

**Tests and journeys** (G-21, G-23)
- [ ] Tests exist for new code toward > 90% coverage; package-scoped journeys have `@usecase`
      annotations where their `owned_paths` are touched and an e2e spec at the convention path
      (`thonnas journeys validate` `missing-e2e`). **Flag** any journey, test or annotation that
      targets the publisher project rather than the package.

**General** — change artifacts exist for every changed file with required fields; task checkboxes
match reality; no scope beyond the task file.

Do not invent findings.

### Step 4: Apply findings

Apply code fixes in this chat; update or add the matching `*.change.md`; mark each apply task done;
then tick every reviewed `- [ ]` in `review-changes.tasks.md`.

**Threshold re-review:** minor fixes (1–2 files and < 20 lines) need no re-review; substantial fixes
(3+ files or 20+ lines) trigger exactly one more review cycle; hard cap 2 cycles.

### Step 5: Changes log and lifecycle

Write `phases/phase-{n}/changes/coding_review.changes.md` (summary counts, applied findings with
file, deferred findings with reasons, passed reviews). Set `coding.review.status = "complete"`,
`completed_at`, `coding.status = "review_complete"`, `updated_at`; history `{ …, "command":
"sdk-thonnas-code-review", "action": "review_applied", "actor": "chat" }`.

### Step 6: Instruct user

```
✅ Code review complete for Phase {n} — {Y} applied, {Z} deferred, {W} passed
🚀 Next: `/sdk-thonnas-verify {n}` — do not skip verification
```

## What this command does NOT do

- ❌ Implement features, capture learnings, or advance phases
- ❌ Block on findings (human decides), invent findings, or review whole files by default
