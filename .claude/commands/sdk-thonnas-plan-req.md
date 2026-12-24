---
description: >-
  Generate the requirements document (feature.md) for a thonnas component,
  module, lib or strategy that will be published
---
# /sdk-thonnas-plan-req — Requirements planning for a published thonnas package

Generate a structured `feature.md` for a package that **you are building to publish** to the thonnas
marketplace: a **component**, **module**, **lib**, or a **strategy** (usually carried by a lib).
The audience of the finished package is other thonnas projects, whose own `sdlc-thonnas` plan-arch
discovers and installs it when it fits. This command therefore writes requirements for the
**package**, never for an application project that merely uses it.

Guideline catalog: `.rulesync/rules/sdk-thonnas-package-guidelines.md` (IDs `S-`, `G-`, `C-`, `M-`,
`L-` are cited below).

## Workflow position

```
[/sdk-thonnas-plan-req] ←── YOU ARE HERE
        ↓
/sdk-thonnas-plan-req-review
        ↓
/sdk-thonnas-plan-arch
        ↓
/sdk-thonnas-plan-arch-review
        ↓
/sdk-thonnas-plan-tasks {n} → /sdk-thonnas-plan-tasks-review {n}
        ↓
/sdk-thonnas-code-it {n} → /sdk-thonnas-code-review {n} → /sdk-thonnas-verify {n}
        ↓
/sdk-thonnas-apply-learnings {n}  → next phase, or publish (`/component-build-publish`,
                                     `/module-build-publish`, `/lib-build-publish`)
```

## Prerequisites

- A prompt describing the package to build (or the change to an existing package).
- You are in the **package's own repository** (the repo root is a thonnas project for the package).
- A valid development branch (`feature/*`, `feat/*`, `bugfix/*`, `hotfix/*`, `fix/*`).

## Plan Mode (recommended)

If your IDE supports Plan Mode, use it before generating: it helps research the codebase, ask
clarifying questions and review an editable plan.

## Execution steps

### Step 0: Ask clarifying questions (minimum 5)

Ask at least 5 before writing `feature.md`. Always cover:

1. **Package kind** — component, module, lib, or strategy-only? (If a component is not meant to be
   edited inline after install or deployed as an app runtime, it shall be a lib — see C-03.)
2. **Capability** — which strategies should this package implement (existing taxonomy keys) or define
   (new)? What should a project user be able to do once it is installed?
3. **Where it runs** — languages/frameworks; for a module: which host component(s) and module code
   paths; for a component: does it support modules and where do they wire in?
4. **Actors** — who or what drives it at runtime (callers, events, schedulers, operators) and who
   installs/configures it?
5. **Out of scope** — what shall it deliberately *not* do (so it stays agnostic and composable)?
6. **Noop vs real** — which contracts does it consume (logging, metrics, dynamic params, email, …)
   and which strategies does it leave noop-by-default?
7. If you could ship only ONE user story, which one?

### Step 1: Initialize session

Manual initialization (works everywhere; the `sdlc-thonnas` helper script is optional):

1. Verify the branch (`git branch --show-current`) matches `feature/*`, `feat/*`, `bugfix/*`,
   `hotfix/*` or `fix/*`; extract the feature id (e.g. `feature/FEAT-011-auth` → `FEAT-011`). On
   `main`/`dev`/`master`/`develop`, **STOP** and ask the user to create `feature/FEAT-{nnn}` (next
   id = highest existing under `project/features/` + 1, or `FEAT-001`).
2. If `project/features/{FEAT-ID}/feature.md` exists and is unrelated to the request, ask the user:
   create a new feature id / extend the existing feature / override (archive the old file as
   `feature.md.archived-{timestamp}`) / cancel.
3. If `project/features/{FEAT-ID}/sessions/` already holds sessions, list them and ask: resume the
   latest, resume a numbered one, or start a new session.
4. New session folder: `project/features/{FEAT-ID}/sessions/{YYYY-MM-DDTHH-MM-SS}_{feat-id-kebab}/`
   (use the real current time).

Optional shortcut when `sdlc-thonnas` is installed in the same project:
`bash .thonnas/libs/sdlc-thonnas/scripts/init-session.sh --command sdk-thonnas-plan-req` (the
`--command` value is informational; JSON output gives `featureId`, `sessionId`, `sessionPath`,
`isNewSession`). If it fails, use the manual steps above.

### Step 2: Load guidance

1. Read `.rulesync/rules/sdk-thonnas-package-guidelines.md` (or its installed copy).
2. If present, read the aggregated draft guidance
   `.thonnas/libs/sdlc-thonnas/generated/rules/aggregates/planning.requirements.draft.aggregate.md`;
   otherwise read each installed package's `sdlc/planning.requirements.draft.md`.
3. **Strategy rules hook:** apply every aggregated rule file named `strategy--*` whose `Strategy rule:`
   banner lists the equivalent sdlc stage `plan-req` (or `all`). They exist only where the strategy is
   active; absence means nothing applies.

### Step 3: Create session files (new session only)

`prompt.md`: the user's original prompt under `# Original Prompt`.

`lifecycle.json` — copy this shape exactly (the CLI and tooling validate it; dot-notation stage keys):

```json
{
  "schema_version": "1.0",
  "session_id": "{sessionId}",
  "feature_id": "{featureId}",
  "created_at": "{ISO-timestamp}",
  "updated_at": "{ISO-timestamp}",
  "metadata": {
    "title": "{extracted-title}",
    "original_prompt": "{user-prompt-text}",
    "lifecycle_flavor": "sdk-thonnas",
    "package": { "kind": "component | module | lib", "key": "{package-key}" },
    "strategies_implemented": [],
    "strategies_defined": [],
    "components_affected": [],
    "modules_affected": []
  },
  "stage": { "current": "planning.requirements" },
  "stages": {
    "planning.requirements": {
      "status": "in_progress",
      "started_at": "{ISO-timestamp}",
      "review": { "status": "not_started" }
    },
    "planning.architecture": {
      "status": "not_started",
      "review": { "status": "not_started", "passes_completed": 0 }
    },
    "planning.tasks": { "status": "not_started", "review": { "status": "not_started" } },
    "implementation": {
      "status": "not_started",
      "review": { "status": "not_started" },
      "phases": {}
    }
  },
  "deviations": [],
  "history": [
    {
      "timestamp": "{ISO-timestamp}",
      "stage": "planning.requirements",
      "command": "sdk-thonnas-plan-req",
      "action": "session_created",
      "actor": "chat"
    }
  ]
}
```

**Schema rules:** `schema_version` is the string `"1.0"`; stage keys are dot-notation
(`"planning.requirements"`, `"planning.architecture"`, `"planning.tasks"`, `"implementation"`); every
stage has a `review` object; `implementation` has `"phases": {}`; `deviations` and `history` are
arrays; `metadata` always has `title`, `original_prompt`, `components_affected`, `modules_affected`.
There is **no** install-dependencies stage in the sdk lifecycle (see `sdk-thonnas-plan-arch`).

### Step 4: Identify actors

An **actor** is a person, event or time-trigger that initiates a journey **with the package**:
a project developer/AI installing and configuring it, a host component or runtime caller invoking
it, an inbound event/webhook, a scheduled job, an operator. Assign stable IDs (`A-1`, `A-2`, …).
Every story shall reference one. Do not model actors of the marketplace itself or of an application
project that merely consumes the package.

### Step 5: Journeys and user stories

**Journeys scope.** Journeys shall describe only the **published package code** (the component,
module or lib being built). Do not write journeys for the publisher project itself (repo/CI/release
mechanics) — those are not behaviour of the package. Journeys declared in the package's
`thonnas-journeys.json` shall be unit-scoped (`component`, `module` or `lib`), never project-scoped,
and their `owned_paths` shall point at package source.

A **journey** is an ordered sequence of stories one actor goes through to reach one larger outcome
(e.g. "enable the package → configure → handle a request → observe metrics"). Identify journeys
first (name + actor + goal), then decompose into stories. Write every story to INVEST
(Independent, Negotiable, Valuable, Estimable, Small, Testable). Prioritise journeys and stories by
value only — `P1` must-have, `P2` should-have, `P3` nice-to-have — never by effort.

Each journey carries one optional `**Possible use_case_ids:**` line: proposed `@usecase` annotation
names for the code that will implement it (or `none identified yet`).

### Step 6: Generate feature.md

Create `feature.md` in the session folder:

```markdown
# {FEAT-ID}: {Title}

## Overview
{1-2 sentences: what package, for whom}

## Package Identity
| Field | Value |
|---|---|
| Kind | component \| module \| lib (strategy carried by: {lib}) |
| Key / name | {key} |
| Implements strategies | {existing taxonomy keys, or "none identified yet — resolve in plan-arch"} |
| Defines strategies | {new keys, or none} |
| Languages / frameworks | {…} |
| Host component(s) and module path(s) | {module only} |
| Supports modules (module path, wiring files) | {component only} |

## Problem Statement
{What capability is missing for thonnas project users? Why a published package?}

## Discovery Statement
{2-4 sentences, plain language, written so a project's own sdlc plan-arch run will recognise this
package for the use case or strategy it needs: capability, strategy keys, when to use, when NOT to.}

## Goals
### Primary Goals
### Secondary Goals
### Non-Goals (Out of Scope)

---

## Actors
### A-1: {Name}
**Type:** person | event | time-trigger
**Description:** …

---

## User Journeys
### J-1: {Journey Name}
**Priority:** P1
**Actor:** A-1
**Goal:** …
**Possible use_case_ids:** [{id}] (or "none identified yet")
**Steps (in order):**
1. US-1: …

---

## User Stories
### US-1: {Title}
**Priority:** P1
**Actor:** A-1
**As a** {role}, **I want** {capability}, **So that** {benefit}.
**Acceptance Criteria:**
- [ ] AC-1.1: {specific, testable}

---

## Package Guideline Requirements
{Table: one row per applicable guideline ID for this package kind — ID | requirement as it applies
here | AC/story that covers it, or "package-wide constraint". Mark non-applicable IDs "N/A — {reason}".}

## Success Criteria
1. {…}

## Operational Metrics
{Metrics the package shall emit (names, units) and params it shall expose as dynamic params —
see G-26. These are package-level, not business metrics of a consuming application.}

## Dependencies
{Contract libs, strategies consumed, host components, native dependencies.}

## Target Audience
- **Primary:** {thonnas project users / AI installing it}
- **Secondary:** {other package authors extending it}
```

#### Requirement-stage "shall" statements (apply per kind; cite IDs in the Package Guideline Requirements table)

**All kinds `[C M L]`**
- `feature.md` shall state the kind and, if a component, whether it supports modules (C-04).
- The requirements shall state that the package uses thonnas contracts via DI for side effects and
  strategies it does not own, and never re-implements capabilities that already have a thonnas
  strategy + contract (G-01 for C/M).
- The requirements shall state that every env var and secret the package needs is declared through
  thonnas config/secrets conventions with the correct key/name prefix and `clonedTo` for externally
  mandated names, and that the package exports env vars and secrets required by the strategies it
  implements (G-03, G-04, G-05).
- The requirements shall forbid hard-coded secrets and shall not require a user-provided secret when
  a script can generate or retrieve it (G-06, G-07).
- The requirements shall include success criteria of **> 90% test coverage**, high coverage of the
  package's own journeys (and `@usecase` annotations for C/M), a passing automated cicd/deploy-per-
  environment test, and passing security review and malware scans (G-21, G-23, G-24, G-25).
- The requirements shall include the deliverables: concise AI-optimized overview doc with strategy-doc
  index, one AI doc per implemented strategy, thonnas prompts for each sdlc phase, concise README,
  and manual setup steps (G-08, G-09, G-10, G-12, G-13).
- The requirements shall state that the package can run fully locally, with example seeded data if
  needed (G-22), and that the repo root is a thonnas project with cicd root/project files that
  publish it (G-15).
- The requirements shall list the logger, metrics and dynamic-params contracts as consumed
  dependencies, its injection profile (G-27) and the metrics and tunable params the package
  emits/exposes (G-26..G-30).

**Component `[C]`** — shall be component-agnostic (C-01), not depend on module packages (C-02),
work under a custom folder name and as multiple instances (C-09, C-10), ship noop contract
implementations (G-01), thonnas infra for local/development/beta/stage/production (C-07),
docker-compose working with `infra-docker` (C-08), a cicd lib/component (C-06), and a mechanism that
aggregates module-contributed native dependencies without carrying them in the published package
(C-05); examples shall be labeled and flagged reference-only in the plan-req prompts (G-11); it shall
ship the noop-report script (G-20).

**Discovery metadata `[C M L]`** — the requirements shall state that the package ships
`project/docs/package-meta/` per `docs/package-metadata-convention.md` (D-01..D-10): the Discovery
Statement, use cases with alternate wordings and synonyms, actors with alternate names, journeys,
when-to-use / do-not-use-when (naming alternatives) and a search-queries relevance set. Draft the
wording here: each use case and journey in `feature.md` shall list at least two alternate
phrasings and each "do not use when" shall name the better package where one exists.

**Component long-term value `[C]`** — the requirements shall also state that the component: declares
extension points, framework-owned files, semver/deprecation policy and a changelog, and passes an
upgrade test (C-11); carries discovery metadata, `when_to_use`/`when_not_to_use` and package-scoped
journeys with `use_case_ids` (C-12); passes the conformance script via `thonnas test --suite
conformance` (C-13); passes a clean-slate install from the packed artifact (C-14); has noop/recording
contract tests and ships strategy conformance tests (C-15); meets license, SBOM, provenance and
security-contact requirements (C-16); declares network egress (C-17); is secure by default (C-18);
implements health, graceful shutdown, fail-fast config validation and tunable resilience params
(C-19); ships a metrics/dynamic-params manifest (C-20); respects data ownership (C-21); has clean
infra apply/destroy and per-instance namespacing (C-22); follows its `component_type` profile (C-23);
has cross-platform, idempotent scripts (C-24, C-25); keeps README tables in sync with config (C-26);
ships strategy-scoped stage rules (C-27); and has a prompt golden-path scenario (C-28). Authz is not
required.

**Module `[M]`** — shall support its declared component+module code paths and multiple languages
(M-01), ship a native-dependency fragment where needed (M-02), install into multiple instances of
the same component with no conflict (M-03), take no hard dependency on provider components (G-01),
label examples and flag them reference-only (G-11), and ship the noop-report script (G-20).

**Module long-term value `[M]`** — the requirements shall also state that the module: declares
supported components, host version ranges and is tested against minimum and latest host (M-04); has
minimal idempotent wiring, a declared blast radius and an install/uninstall/reinstall round trip
(M-05); namespaces all instance-visible names (M-06); exposes a per-module gate (M-07); owns and
namespaces its data, through storage strategy contracts, with sane migrations (M-08); has no config
or dependency-fragment collisions (M-09); prefers strategies over module dependencies (M-10);
documents behaviour under noop (M-11); declares its public API/events and, for UI, i18n and
accessibility (M-12); defines business metrics (M-13); declares its footprint (M-14); follows `tm-`
naming (M-15); keeps multi-language parity (M-16); defines a reference host (M-17); declares
extension points and ships the architecture-review prompt (M-18); and satisfies the carried-over
component rules (M-19) and module discovery emphasis (M-20).

**Lib `[L]`** — shall live in `{repo}/lib/` under a project-package repo root (L-01), declare its
profile (architecture, process, tooling, plugin, runtime; L-02) and the consumer-facing public surface
(L-04), write generated files under `/.thonnas/libs/{lib-name}/generated` (G-16) and declare any
other files it writes (L-10), ship sdlc guideline files per stage (G-10), and be found by the
technical need and strategies it implements (L-16). Capture which profile gates replace line coverage
and what consumers must be able to vary through hooks or config, since a lib is not patched inline.
Carried-over component rules: L-18.

**Strategy `[S]`** — shall have a taxonomy-aligned key (S-01), TypeScript interface(s) as source of
truth with other languages code-generated (S-02), declared config/secret names and value formats
(S-03), and AI notes on when to use / not use it (S-04).

**IMPORTANT**
- Identify actors before journeys and stories; follow "As a / I want / So that" exactly.
- Checkbox acceptance criteria: `- [ ] AC-X.Y:`.
- Order by priority (P1 → P3), value only.
- Journey step lists shall reference real `US-N` ids in the document.
- Do NOT include implementation design (that's plan-arch), tasks, or code.

### Step 7: Update lifecycle state

Read the existing `lifecycle.json`, change only these fields and write the **complete** file back:
`updated_at`; `stages["planning.requirements"].status = "drafted"`; `…drafted_at`;
`metadata.package` and (if known) `metadata.strategies_implemented` / `strategies_defined`;
append history `{ "timestamp", "stage": "planning.requirements", "command":
"sdk-thonnas-plan-req", "action": "feature_md_generated", "actor": "chat" }`.

### Step 8: Instruct user

```
✅ Requirements document generated: feature.md
📋 Session: {featureId} / {sessionId} — {sessionPath}
📋 Package: {kind} {key} — strategies: {implemented | defined}
📋 Summary: Actors {n}; Journeys {n} (P1/P2/P3); Stories {n} (P1/P2/P3)
🚀 Next: review feature.md, then run `/sdk-thonnas-plan-req-review`.
```

## What this command does NOT do

- ❌ Generate architecture, tasks or code
- ❌ Run the review (`/sdk-thonnas-plan-req-review`) or advance stages automatically
- ❌ Write journeys or stories for the marketplace/publisher project itself or for an application
  project that consumes the package
- ❌ Estimate effort (priority is value only)
