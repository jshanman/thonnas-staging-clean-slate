---
description: >-
  Build, test and validate one phase of a published thonnas package against the
  package guideline gates
---
# /sdk-thonnas-verify {n} — Verification (per phase)

Execute `phases/phase-{n}/tasks.verify.md` top to bottom, run the guideline gates below, handle
fix/retest cycles, and record `verification-results.md`.

## Workflow position

```
/sdk-thonnas-code-review {n} → [/sdk-thonnas-verify {n}] ←── YOU ARE HERE → /sdk-thonnas-apply-learnings {n}
```

## Prerequisites

- `phases/phase-{n}/tasks.verify.md` exists
- `coding.status === "review_complete"` (preferred); if not, warn, ask, log a deviation; if coding is
  `not_started`, refuse and point to `/sdk-thonnas-code-it {n}`

Phase number: argument, else `stages.implementation.current_phase`, else ask.

## Execution steps

### Step 1: Resume session and load context

Find the session with `stages.implementation.phases["{n}"]`. Read `tasks.verify.md`, `feature.md`
(AC text), the installed packages' `sdlc/coding.verify.md` relevant to this package
(for troubleshooting and how to run unit/integration/e2e tests), and the package's own test notes.
**Strategy rules hook:** apply `strategy--*` rules whose banner lists the equivalent sdlc stage
`verify` (or `all`).

### Step 2: Update lifecycle (start)

Set `stages.implementation.phases["{n}"].verification` = `{ "status": "in_progress", "started_at",
"verify_task_file_path" }`, `stage.current_step = "verification"`, `updated_at`; history `{ …,
"stage": "implementation", "phase": n, "step": "verification", "command": "sdk-thonnas-verify",
"action": "verification_started", "actor": "chat" }`.

### Step 3: Execute verification tasks

Run `tasks.verify.md` **top-to-bottom without reordering**. For each `V-{n}.{seq}`: run its command,
compare against the expected result, show `✅ PASSED` / failure. Static checks must pass before the
runtime checks of the same package.

Infrastructure rules: start only services the package under test depends on (its docker-compose
config); never stop other running containers — warn the user (port conflicts) and offer: stop it /
skip runtime checks / abort. Use `thonnas setup`, `thonnas build` and `thonnas config setup` only
when the package's own scripts require them; if `thonnas config setup` asks for user-provided
secrets, ask the user — never invent values.

### Step 4: Guideline gates (the package shall pass these)

Run each gate that applies to the package kind, whether or not it was written into `tasks.verify.md`;
add a missing gate as a check and record it. A gate that cannot run is **BLOCKED**, not passed.

| Gate | Applies | The package shall… | How |
|---|---|---|---|
| Host compatibility | M | install into minimum supported and latest host; `validate-module-dist-patches.sh` passes (M-04) | per-host install test; patch validation |
| Install round trip | M | install → uninstall → reinstall leaves host byte-identical; only allow-listed paths change; no silent data loss (M-05) | diff host tree before/after |
| Isolation | M | two instances in one host and two modules together work without name or config collisions (M-03, M-06, M-09) | automated multi-instance and fragment-merge tests |
| Module gate | M | gate off disables the module, gate on restores it (M-07) | toggle test via dynamic params |
| Data | M | migrations apply and roll back or are forward-compatible; seeds separate (M-08) | migration test |
| Degradation | M | module behaves per the degradation matrix under noop contracts (M-11) | noop-host test |
| Language parity | M | all code paths pass shared test vectors (M-16) | shared vector suite |
| Discovery metadata | C M L | ship `project/docs/package-meta/` complete and consistent (D-01..D-09) | `node …/package-conformance.mjs --only CF-DISCOVERY`; review `--preview-search`; confirm the pack includes the files |
| Conformance script | C M L | pass `package-conformance.mjs` (G-03, G-06, G-14, C-12, C-13 and the static items it covers) | `thonnas test --suite conformance` (runs `scripts/test.conformance.sh`); zero errors, warnings reviewed, waivers carry reasons |
| Clean-slate install | C | install from the packed artifact into an empty project, `config setup`, build, start, health (C-14) | pack, then the clean-slate test; check pack allow-list and size budget |
| Upgrade | C | previous release + edits to declared extension points upgrades without conflicts (C-11) | upgrade test |
| Contract swappability | C | pass noop and recording contract tests; ship strategy conformance tests (C-15) | run the contract test suite |
| Supply chain | C | license scan, SBOM, lockfile, provenance in cicd (C-16); egress matches declaration (C-17) | scanners; compare egress to code |
| Operability | C | health endpoints, graceful shutdown, fail-fast boot validation (C-19); metrics/params manifest matches emitted names (C-20) | start/stop tests; manifest diff |
| Infra hygiene | C | apply twice with no diff, destroy leaves no orphans (C-22) | apply/destroy test |
| Script portability | C M L | scripts run twice with no diff and on Git Bash/WSL/macOS/Linux (C-24, C-25) | run twice; CI matrix |
| Coverage | C M L || Coverage | C M L | have > 90% test coverage (G-21) | run the language's coverage command; report % |
| Journey coverage | C M L | have high coverage of its package-scoped journeys, and of `@usecase` annotations for C/M (G-23) | `thonnas journeys impact`; `thonnas test e2e --only <id>`; `thonnas journeys validate` |
| thonnas-* schemas | C M L | have all thonnas-* files valid for the min CLI version (G-14) | the CLI's validate/check commands for config, secrets, package, cicd, infra, db, ai |
| Env/secret integrity | C M L | have no dangling/orphaned env var or secret references, correct prefix, `clonedTo` for mandated names, exports per implemented strategies, no hard-coded secrets (G-03..G-07) | scan code/compose/scripts/docs against `thonnas-config.json` and `thonnas-secrets.json`; secret scanner |
| Contract injection | C M L | inject logger, metrics and dynamic-params contracts per the injection map and expose params through the manifest (G-26) | contract tests with noop and recording implementations; check manifest entries and emitted metric names |
| Strategy conformance | S, any implementer | match the strategy interface and config/secret formats; generated languages match the TypeScript contract (S-02, S-03) | contract/codegen drift check |
| Noop report | C M | provide the standard script listing strategies still on noop (G-20) | run the script; output matches expectation |
| cicd | C M L | have a cicd script that works and deploys to each environment in isolation (G-24) | the automated cicd/deploy test |
| Custom component name | C | work as a folder matching its key and under a custom name (C-09) | install under `{key}` and `{key}-custom-name` and run tests |
| Multi-instance | C, M | work with multiple instances in one project (C-10) / install into several instances of the same host component with no conflicts (M-03) | the automated multi-instance test |
| Native dependencies | C, M | C: root native file free of module deps and aggregation works (C-05); M: fragment file valid (M-02) | install/uninstall a module and diff the root native file |
| Local run | C M L | run fully locally with seeded example data if needed (G-22) | start per scripts; health check; seeded data present; examples labeled |
| Security | C M L | pass security review and open source malware scans (G-25) | dependency/malware scanners, security review checklist |
| Docs and prompts | C M L, S | have AI overview + strategy-doc index, per-strategy docs, thonnas prompts, README, manual setup steps; S: when-to-use notes (G-08..G-13, S-04) | check files exist, are concise and match code |
| Layout | C M L | place generated files, scripts and shipped code at the kind-specific paths and gitignore them (G-16..G-19, L-01) | path and gitignore checks |
| Lib surface | L | keep the public surface additive within a major, with a committed snapshot (L-04) | `package-conformance.mjs` (snapshot drift); diff against the previously published version |
| Lib collisions | L | install beside the other installed libs and `thonnas ai sync` for every target without collisions (L-05, L-07) | fixture project install + sync for each AI target |
| Lib profile gates | L | meet the profile gates instead of line coverage: asset validation, strategy/contract machinery, tooling fixtures and drift checks, plugin conformance, process golden path (L-02, L-08, L-09, L-10, L-12, L-15) | profile-specific commands from the design; golden fixtures; `--check` modes |
| Lib platforms | L | run scripts on Windows (Git Bash), macOS and Linux and declare doctor/engines (L-11) | CI matrix or manual run on each platform |
| Infra (component) | C | have infra for local/development/beta/stage/production and docker-compose working with `infra-docker` (C-07, C-08) | validate the infra file; `docker compose config` and up |

Gates for items scheduled for a later phase are marked `deferred (phase {m})`, not passed.

### Step 5: Fix/retest cycle

On a failing check: analyse, make the minimal fix, log it (cycle, check id, file, description),
re-run **only** the failing check; up to 3 cycles per check, then mark it failed. Static before
runtime.

### Step 5b: Blocked checks

A check that cannot run because of an external dependency or infrastructure problem outside this
phase's code is **BLOCKED**. Try to resolve the blocker (max 2 attempts); otherwise record it with the
reason and mark dependent checks `BLOCKED (depends on V-{n}.{seq})`. Blocked checks are not passed
checks: overall status shall be `"blocked"` if any check was blocked.

### Step 6: Journey impact gate

Run `thonnas journeys impact` (default `--include-hooks all`). A nonzero `undeclared` count fails the
stage unless waived with `--waive` and a reason logged on a `Journey impact waiver:` line in the
`## Summary` block of `verification-results.md`. Then run `thonnas test e2e --only <id>` for every
package-scoped journey in `directly_touched` / `indirectly_touched`; a failing or missing spec fails
the stage unless waived the same way (`E2e coverage waiver:`). The impact result is a triage signal,
not a substitute for running the e2e suites. Fix/retest on failure.

### Step 7: Re-review fixes

If code fixes were made, review them inline against `coding.review.md` rules (and the
`sdk-thonnas-code-review` checklist) using only the fix diffs; do **not** modify any `coding.*`
lifecycle fields — this command owns only `verification.*`. Apply the same threshold rule as
`sdk-thonnas-code-review` (substantial fixes get one extra review; hard cap 2 cycles) and re-run only
affected checks. Record each cycle under `verification.cycles[]` with `fix_review_status`.

### Step 8: Write `phases/phase-{n}/verification-results.md`

Summary (components/packages verified, total checks, passed/failed/blocked/deferred, fix cycles, any
waiver lines), per-check results, guideline gate table with result per gate, and the fix log.

### Step 9: Update lifecycle (complete)

Set `verification.status` to `"passed"` (all executed and passed, none blocked or failed),
`"failed"` or `"blocked"`; `completed_at`; `total_tests_passed`, `total_tests_failed`,
`total_tests_blocked`; `runtimes_verified`; append cycles; `updated_at`; history `{ …, "step":
"verification", "command": "sdk-thonnas-verify", "action": "verification_passed |
verification_failed | verification_blocked", "actor": "chat" }`.

### Step 10: Instruct user

All passed: summarise counts and gates and suggest `/sdk-thonnas-apply-learnings {n}`. Blocked: list
each blocked check and recommend resolving blockers and re-running `/sdk-thonnas-verify {n}` first
(blocked is **not** verified). Failed: list failures and options (fix manually and re-run, or capture
learnings with status failed).

## What this command does NOT do

- ❌ Review code quality holistically (`/sdk-thonnas-code-review`) or capture learnings
- ❌ Implement new features, generate verification tasks, or reorder `tasks.verify.md`
- ❌ Skip failed checks or treat blocked checks as passed
- ❌ Stop other running containers without permission
- ❌ Modify `coding.*` lifecycle fields

## Resumption

Re-run `/sdk-thonnas-verify {n}`; verification is idempotent and re-verifies earlier passes.
