---
description: >-
  Generate the architecture design (feature.design.md) for a published thonnas
  package — strategy resolution first, contract injection everywhere
---
# /sdk-thonnas-plan-arch — Architecture planning for a published thonnas package

Generate `feature.design.md` from the reviewed `feature.md`. The package is a **component, module or
lib** (optionally carrying a new **strategy**) that you will publish so other thonnas projects can
discover and install it through their own `sdlc-thonnas` plan-arch runs. A package is discoverable
and reusable only if it (a) implements the right **strategy**, (b) consumes thonnas **contracts**
instead of reinventing them, and (c) exposes **logging, metrics and dynamic params** like every other
thonnas package. This command is organised around exactly those three things.

Catalog of guideline IDs: `.rulesync/rules/sdk-thonnas-package-guidelines.md`.

## Workflow position

```
/sdk-thonnas-plan-req → /sdk-thonnas-plan-req-review
        ↓
[/sdk-thonnas-plan-arch] ←── YOU ARE HERE
        ↓
/sdk-thonnas-plan-arch-review     (single pass)
        ↓
/sdk-thonnas-plan-tasks {n}
```

There is no install-dependencies step: a package author works in the package's own source repo and
depends on thonnas contract libs through `thonnas-package.json`, not on a project's installed set.

## Prerequisites

- `feature.md` exists in the session folder
- `lifecycle.json`: `stages["planning.requirements"].review.status` is `complete` (preferred)
- Valid development branch (`feature/*`, `feat/*`, `bugfix/*`, `hotfix/*`, `fix/*`); on
  `main`/`dev` STOP and ask the user to create/switch to the next `feature/FEAT-{nnn}`

## Design principles (read before Stage B)

1. **Strategy first.** The package exists to implement one or more strategies. Do not design classes
   until each capability in `feature.md` is resolved to *an existing strategy it implements* or *a new
   strategy it defines*.
2. **Contracts, not implementations.** For anything the package does not own (logging, metrics,
   dynamic params, email, events, auth context, …) depend on the thonnas contract via DI and rely on
   the noop or whatever implementation the host wires. Never re-implement a capability that already
   has a strategy + contract.
3. **Observable and tunable by default.** Design the logger, metrics and dynamic-params injection
   everywhere it is relevant (Stage C). How the contracts are satisfied is out of scope for this
   package.
4. **Agnostic and composable.** No hard references to other components/modules unless they are true
   dependencies (G-01, C-01, C-02).

## Execution steps

### Step 0: Ask clarifying questions (minimum 5)

Examples: Which existing strategy keys already describe this capability — have you read their docs?
Which parts of the contract surface (methods, config, secrets) must be configurable by a consumer?
Which operations deserve metrics and which parameters would a project want to A/B test? Which
languages must the contract be generated for? What must stay noop-by-default? What alternatives were
already considered?

### Step 1: Resume session

Find `project/features/{FEAT-ID}/sessions/*/lifecycle.json` where
`stages["planning.requirements"].status` is `drafted` or later; use the most recently updated one.
None found → STOP and tell the user to run `/sdk-thonnas-plan-req`.

### Step 2: Soft enforcement check

If `stages["planning.requirements"].review.status` is not `complete`, warn (architecture may be
designed against unreviewed requirements) and ask whether to continue; if continuing, append a
`deviations` entry (`from_stage: planning.requirements`, `to_stage: planning.architecture`,
`expected_status: complete`, `actual_status`, `user_acknowledged: true`). If requirements are
`not_started`, refuse.

### Step 3: Load context — local sources only

Read all of the following before designing. **Resolve everything from local, already-installed
sources; do not query any remote catalogue.**

1. `feature.md` from the session folder.
2. Guideline catalog (`sdk-thonnas-package-guidelines.md`).
3. Registries (installed ground truth): `.agents/memories/thonnas-strategy-registry.md`,
   `thonnas-lib-registry.md`, `thonnas-component-registry.md`, `thonnas-module-registry.md`.
4. Strategy knowledge: `.agents/memories/arch-thonnas--thonnas-strategy-selection.md`; every strategy
   doc `spec/strategies/docs/{strategy-key}.md` shipped by installed libs (for example under
   `.thonnas/libs/arch-thonnas/spec/strategies/docs/`) and strategy docs under `docs/rules/strategies`.
5. Contract docs for the three mandatory contracts, wherever the installed contract lib keeps them
   (for `arch-thonnas`: `modules/contracts/docs/contracts/logging-tm-logger.md`, `metrics-otel.md`,
   `dynamic-params.md`) and their strategies: `observe.logging.structured`, `observe.metrics.portable`,
   `config.dynamic-params.portable` (plus `architecture.contracts.portable`).
6. Draft guidance aggregate if present
   (`.thonnas/libs/sdlc-thonnas/generated/rules/aggregates/planning.architecture.draft.aggregate.md`);
   otherwise each installed package's `sdlc/planning.architecture.draft.md`.
   **Strategy rules hook:** apply every `strategy--*` aggregated rule whose banner lists the
   equivalent sdlc stage `plan-arch` (or `all`) — e.g. the dynamic-params strategy's plan-arch rules
   (scope gates, param ownership, port wiring) when `config.dynamic-params.portable` is required.

### Step 4: Update lifecycle state (start)

Read the full `lifecycle.json`, then write it back with `updated_at`;
`stage.current = "planning.architecture"`; `stages["planning.architecture"].status = "in_progress"`,
`started_at`; history `{ …, "stage": "planning.architecture", "command": "sdk-thonnas-plan-arch",
"action": "draft_started", "actor": "chat" }`.

### Stage A — Package kind and boundary

Record in `architecture/stage-a-package-boundary.md`:
- Final kind (component / module / lib) with reasoning. **A component shall be a lib if it is not
  meant to be modified inline once installed or deployed as an app runtime (C-03).**
- Module: host component key(s), module code path(s) per language, what the host must provide
  (contracts, noop). Component: whether it supports modules, module path, wiring file references (C-04).
  Lib: contents under `{repo}/lib/` with a project-package repo root (L-01), and the profile
  (architecture, process, tooling, plugin, runtime; L-02) that decides which gates apply.
- In scope / out of scope; what stays in *other* packages (ownership), so the package remains
  agnostic.

### Stage B — Strategy resolution (MOST CRITICAL — spend most of the effort here)

**Goal:** every capability in `feature.md` ends up as exactly one of
**IMPLEMENT-EXISTING** (the package implements a strategy that already exists in the taxonomy),
**EXTEND-EXISTING** (implements an existing strategy and proposes a documented addition), or
**DEFINE-NEW** (the package introduces a new strategy).

**B1. Enumerate capabilities.** From the Discovery Statement, goals, stories and journeys, list each
distinct technical capability in one line each (what it does, not how).

**B2. Search for an existing strategy — exhaustively and locally.** For each capability:
1. Scan the strategy registry and every `spec/strategies/docs/*.md` you can reach for keys in the
   capability's namespace (`auth.*`, `comms.*`, `config.*`, `observe.*`, `storage.*`, `infra.*`,
   `commerce.*`, …) **and** adjacent namespaces, plus synonyms.
2. Read the **full strategy doc** of every plausible candidate (not just its title).
3. For each candidate compare: intent and when-to-use / not-to-use; the contract interface
   (methods, argument signatures); declared config/secret names and value formats; provider vs
   portable split (e.g. `*.portable` vs `*.provider`) — decide which side this package is.
4. Record a row per candidate in the **Strategy Decision Table**: key | verdict (exact / partial /
   adjacent / no) | evidence (doc section) | gaps.

**B3. Decide.** Prefer in this order: IMPLEMENT-EXISTING (exact) → IMPLEMENT-EXISTING + adapter →
EXTEND-EXISTING → DEFINE-NEW. DEFINE-NEW is allowed only when every B2 candidate is `no`/`adjacent`
for a stated reason (different contract, incompatible config shape, different scope), and the table
shows that reason. Never silently pick a "close enough" strategy: partial matches shall list their
gaps and how each is closed.

**B4. If DEFINE-NEW (or EXTEND-EXISTING)** — write the strategy definition (S-01..S-04):
- **Key** aligned with the strategy taxonomy (`{namespace}.{name}`, with `.portable`/`.provider`
  if the split applies) (S-01).
- **Contract:** TypeScript interface(s)/types for the injectable service(s) — method names and
  argument signatures — as the single source of truth; the plan for code-generating each other
  language's implementation from it (S-02).
- **Config and secret names and value formats** every implementation must match, following thonnas
  naming conventions (S-03).
- **When to use / when NOT to use** notes written for AI architecture planners, naming the existing
  strategies it is confused with and why it differs (S-04).
- **Noop implementation** and the host-visible behaviour of the noop.
- **Where it lives:** the lib/package and path of its `spec/strategies/docs/{key}.md`, its
  `implements_strategies` (provider side) and `requires_strategies` (consumer side) entries.
- **Discoverability:** the one-paragraph description that will let another project's plan-arch find
  this strategy and this package.

**B5. Declare** the final `implemented_strategies` / `implements_strategies` list and
`requires_strategies` list for `thonnas-package.json`. The package shall export env vars and secrets
as required by each implemented strategy (G-05).

Output: `architecture/stage-b-strategies.md` — Strategy Decision Table, per-capability decision,
strategy definition(s), declared lists.

### Stage C — Contract injection map (MOST CRITICAL; core four plus the archetype profile)

First state the package's **injection profile** (from `component_type`; see "Injection profiles" in
the guideline catalog) and list every U and D injectable it requires (G-26, G-27), applying G-28
(flags vs params), G-29 (typed config) and G-30 (gap contracts: use if present, else a local
interface plus an open question). The package **shall inject the thonnas logger, metrics,
dynamic-params and operation-context contracts at its boundaries** (G-26), producing extensive logging and metrics and exposing relevant params through
dynamic params so projects can tune and A/B-test behaviour. Design against the contract interfaces
only; do **not** design logger/metrics/params backends, exporters or providers, and do not care how
the contracts are satisfied (noop, real or test implementations are the host's concern).

For **every** boundary unit of runtime behaviour — each service/class with behaviour, request
handler, controller, job/consumer, adapter at a side-effect boundary (I/O, network, DB, queue),
error path, retry/fallback, and each strategy method implemented (pure functions are exempt) — and
for each archetype-profile injectable the unit needs (health probe, event publish/consume, clock,
lock, dedupe, error reporter, localization, ...), fill one row in
`architecture/stage-c-contracts-injection.md`:

| Unit / location | Context: restored/propagated? | Logger: injected? levels + structured fields + correlation id | Metrics: names, type (counter/histogram/gauge), unit, labels | Dynamic params: key, type, default, scope (global vs package-scoped), why tunable / A/B |
|---|---|---|---|---|

Rules for the map:
- Every unit that performs I/O or a decision shall have a logger and metrics entry; "N/A" needs a
  one-line reason.
- Log at entry/exit of operations, on every error and fallback, and on every dynamic-param decision
  (log the resolved value); never log secrets or personal data.
- Metric names shall follow thonnas naming conventions (package-key prefixed); record count, latency
  and outcome (success/error) for each operation, plus domain-specific counters.
- Every tunable constant (timeouts, limits, thresholds, retry counts, feature switches, algorithm
  variants, rollout percentages) shall be a dynamic param with a safe default and a manifest entry;
  nothing tunable may stay a hard-coded constant without a stated reason.
- Show where each contract is created/bound (host root) and injected (constructor/DI, with scope
  pre-set for modules) in the wiring diagram. Tests and local shells use the noop implementations.
- Contract libs per language shall be listed as dependencies (C: G-02).

### Stage D — Contracts consumed, config, secrets, packaging

Record in `architecture/stage-d-config-packaging.md`:
1. **Other contracts consumed** (beyond the three above) mapped to strategies; the noop the package
   relies on or ships (`[C]` ships noops, `[M]` relies on host noop/wired impl, never a hard
   dependency on a provider component) (G-01).
2. **Env vars and secrets** table: name | prefix rule (component key / module key / lib name) |
   source (imports / exports / internal / infra derivation) | `clonedTo` target for externally
   mandated names | required by strategy | secret? (G-03, G-04, G-05). No dangling or orphaned
   references. No hard-coded secrets; generate or script-retrieve instead of asking the user (G-06,
   G-07).
3. **Native dependencies:** `[C]` the root native file shall carry no module dependencies, plus the
   mechanism that aggregates installed modules' native deps (C-05); `[M]` the fragment dependency
   file, its place and format (M-02).
4. **Layout and thonnas-* files** conforming to the min CLI version (`thonnas-package.json` (+lock),
   `thonnas-config.json`, `thonnas-secrets.json`, `thonnas-cicd.json`, and `thonnas-infra.json`,
   `thonnas-db.json`, `thonnas-ai.json` where relevant) (G-14); generated dir and gitignore (G-16,
   G-19); setup/build/start/stop scripts only where needed (G-17); `/scripts` vs installed scripts
   (G-18); the noop-report script (G-20, C/M); repo-root thonnas project with publishing cicd root +
   project files (G-15).
5. **Component only:** infra file preconfigured for local/development/beta/stage/production with
   minimal resources (C-07); docker-compose working with `infra-docker` (C-08); custom-name support
   and multi-instance isolation (C-09, C-10); a cicd lib/component (C-06); component agnosticism
   and no module-package dependencies (C-01, C-02).
6. **Module only:** multi-instance safe install into several hosts of the same component name with
   no conflicts (M-03); multi-language/multi-component code paths (M-01).
6b. **Module long-term value `[M]`** — the design shall specify per unit: supported components,
   host version ranges and the min/latest host test matrix (M-04); the wiring files, blast-radius
   allow-list and install round-trip test, including conflicting hooks (M-05); the namespace scheme
   for DI tokens, routes, topics, cache keys, tables and metrics (M-06); the module gate param
   (M-07); owned data, engines, migrations and seeds (M-08); config/dependency fragment collision
   tests (M-09); module-to-module dependencies, ranges and load order (M-10); the degradation matrix
   and install-time strategy check (M-11); the public API/events and, for UI, i18n/a11y (M-12); the
   business metrics catalog (M-13); footprint and egress (M-14); `tm-` naming (M-15); multi-language
   test vectors (M-16); the reference host (M-17); extension points and the architecture-review
   prompt (M-18); and the carried-over component items (M-19).
7. **Component long-term value `[C]`** — the design shall specify: extension points, framework-owned
   files, deprecation aliases and the upgrade test (C-11); `thonnas-package.json` discovery fields,
   `when_to_use`/`when_not_to_use`, journeys with `use_case_ids` (C-12); `thonnas.conformance`
   config and `scripts/test.conformance.sh` (C-13); clean-slate packed-artifact test, pack allow-list
   and size budget (C-14); noop/recording contract tests and strategy conformance tests (C-15);
   license, lockfile, SBOM, provenance, security contact, sunset policy (C-16); `network_egress`
   (C-17); secure-by-default measures (C-18); health, shutdown, boot-time config validation, tunable
   resilience params (C-19); the metrics/dynamic-params manifest and trace propagation (C-20); data
   ownership, migrations and seeds (C-21); infra idempotency, destroy, tagging, instance-safe ports,
   cost hints (C-22); the `component_type` profile and UI a11y/i18n/bundle budgets (C-23);
   cross-platform idempotent scripts (C-24, C-25); README generation or drift test (C-26);
   strategy stage rules (C-27); prompt golden-path scenario (C-28). Authz is not required.
8. **Lib only (L-01..L-18):** design (a) layout `{repo}/lib/` under a project root and the exported
   assets table with consumers (L-01, L-03); (b) the profile and its gates (L-02); (c) the public
   surface snapshot, semver and deprecation policy (L-04); (d) namespacing and collision test (L-05);
   (e) dependencies and footprint (L-06); (f) asset validation (L-07); (g) per profile: architecture
   strategy/contract machinery (L-08), tooling supply chain, script conventions and golden fixtures
   (L-09), plugin API and secret inputs (L-12), process golden path (L-15), runtime injection (G-26
   for runtime and tooling code); (h) declared outputs and `--check` modes (L-10); (i) doctor,
   platforms and CLI minimum (L-11); (j) AI-context budget (L-13); (k) tested recipes (L-14);
   (l) discovery emphasis (L-16); (m) lifecycle and deprecation (L-17); carried-over rules (L-18).

### Stage E — AI documentation and prompts deliverables

Plan the files that make the package usable by other projects' AI (G-08..G-13, S-04):
- Concise AI-optimized overview in root AI context under `.rulesync`, with an index of every
  implemented strategy doc.
- One AI doc per implemented strategy, at the thonnas standard location/name/format.
- thonnas prompts for each sdlc phase (component: how to implement controllers/services, inject
  config, review rules by language/framework, how to run service/unit/integration/e2e tests; module:
  the same per component+module path; lib: per-stage sdlc guideline files).
- Examples, if any, labeled and flagged in the plan-req prompts as reference-only, to be disabled or
  removed once the consuming project provides real scope (G-11, C/M).
- Concise README and manual setup steps (G-12, G-13).
- **Discovery metadata** under `project/docs/package-meta/` (D-01..D-10; convention and templates in
  `docs/package-metadata-convention.md`, `templates/package-metadata/`): overview, use cases, journeys,
  actors, when-to-use, glossary, search-queries; include the pack allow-list entry that ships them,
  and the id map linking use cases ↔ `thonnas-journeys.json` ↔ `@usecase` annotations. Design the
  metadata with the strategy decision in mind: the package shall be findable by the **need** and by
  each implemented strategy, and shall name the existing packages it is not.

---

## Mandatory design document sections

Mark non-applicable sections `N/A — {reason}`; never omit.

1. **Package identity and kind decision** — from Stage A (including lib-vs-component, C-03).
2. **Strategy resolution** (MOST CRITICAL) — copy the final Strategy Decision Table and
   per-capability decision (IMPLEMENT-EXISTING / EXTEND-EXISTING / DEFINE-NEW) from Stage B; every
   capability has exactly one row.
3. **Strategy definition(s)** — S-01..S-04 content for each DEFINE-NEW/EXTEND-EXISTING, or `N/A`.
4. **Contract injection map** (MOST CRITICAL) — logger, metrics, dynamic params, per unit (Stage C),
   plus the wiring/DI diagram and the dynamic-params manifest (key, type, default, scope).
5. **Other contracts consumed and noop plan** (G-01, C-01, C-02).
6. **Config, env vars and secrets** (G-03..G-07).
7. **Architecture overview and wiring** — ASCII diagram, component/module/lib boundaries, data flow.
8. **Runtime behaviour and sequence flows** — 2-3 key journeys of the package; error/fallback flows.
9. **Interfaces and data models** — TypeScript interfaces (contract source of truth), schemas,
   events; per-language code-generation plan.
10. **Packaging layout and thonnas-* files** (G-14..G-20, C-05..C-08, M-02, L-01).
11. **AI docs and prompts deliverables** (Stage E).
12. **Security considerations** — secrets, input validation, malware/security scan plan (G-25).
13. **Compatibility and versioning** — package semver, contract/strategy interface evolution,
    deprecation of config names, upgrade path for installed consumers.
14. **Implementation phases** — numbered, small-to-medium; each with scope, prerequisites,
    deliverables, effort estimate, exit criteria, references to stories/ACs; Phase 1 = smallest
    deliverable validating the core strategy implementation.
15. **Alternatives considered** — ≥2 per major decision, with concrete rejection reasons (including
    the rejected existing strategies from Stage B).
16. **Trade-offs and decisions** — ≥2 with pros/cons/mitigations.
17. **Performance requirements** — latency/throughput/resource targets *of the package* and how they
    are benchmarked (specific, not "fast").
18. **Risks and technical debt** — likelihood and impact per risk.
19. **Testing and validation strategy** — > 90% coverage per package (G-21); journey and `@usecase`
    coverage (G-23); automated cicd + deploy-to-each-environment-in-isolation test (G-24); custom
    component name and multi-instance tests (C-09, C-10, M-03); noop-report script test (G-20);
    contract tests against the strategy interface in each language; security review + malware scans
    (G-25); how to run service/unit/integration/e2e tests.
20. **Local development** — running fully locally with seeded example data (G-22); labeled examples
    (G-11); setup/build/start/stop scripts only where needed.
21. **Considerations intentionally out of scope.**
22. **Open questions.**

## Section completeness self-check

- [ ] All 22 sections present or `N/A — reason`
- [ ] Every capability in `feature.md` has exactly one Stage B decision and a Strategy Decision Table
      row with evidence; every rejected existing strategy has a stated reason
- [ ] DEFINE-NEW strategies carry S-01..S-04 content, a TS interface and config/secret formats
- [ ] The contract injection map covers every unit of runtime behaviour with logger, metrics and
      dynamic-params entries (or an explicit one-line `N/A` reason); every tunable constant is a
      dynamic param
- [ ] Every env var/secret has a prefix-compliant name, an owner and a `clonedTo` where needed; none
      dangle; no secret is hard-coded or needlessly user-provided
- [ ] No design element depends on a provider component or re-implements an existing strategy
- [ ] All guideline IDs applicable to this kind are addressed somewhere in the document
- [ ] Journeys referenced are package-scoped only
- [ ] Implementation phases reference stories/ACs; ≥2 alternatives; ≥2 trade-offs; specific
      performance targets; risks have likelihood and impact

### Step 5: Update lifecycle state (complete)

Read the full `lifecycle.json`; write back with `updated_at`;
`stages["planning.architecture"].status = "drafted"`, `drafted_at`;
`review.passes_completed` ensured (default `0`); `metadata.strategies_implemented` and
`metadata.strategies_defined` set from Stage B; `metadata.components_affected` /
`modules_affected` updated; history `{ …, "command": "sdk-thonnas-plan-arch", "action":
"design_md_generated", "actor": "chat" }`.

### Step 6: Instruct user

```
✅ Architecture design generated: feature.design.md
📋 Package: {kind} {key}
📋 Strategies: {n} implement-existing, {n} extend-existing, {n} define-new
📋 Contract injection map: {n} units — logger/metrics/dynamic params covered; {n} dynamic params
📁 Session: architecture/stage-a-package-boundary.md, stage-b-strategies.md,
   stage-c-contracts-injection.md, stage-d-config-packaging.md
🚀 Next: review, then run `/sdk-thonnas-plan-arch-review`
```

## What this command does NOT do

- ❌ Generate task breakdowns or code
- ❌ Run the review or advance stages automatically
- ❌ Skip Stage B or Stage C
- ❌ Define a new strategy before every existing candidate was read and rejected with evidence
- ❌ Design logger, metrics or dynamic-params backends, exporters or providers
- ❌ Hard-code references to other components/modules or depend on module packages (components)
- ❌ Query any remote catalogue; resolution uses only locally installed registries and strategy docs
- ❌ Silently edit `feature.md` — propose additions and obtain user approval, record a `deviations`
  entry, and append with a traceability note
