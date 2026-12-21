---
description: Run isolated component reviews on the architecture design document
---
# /plan-arch-review - Architecture Review Command

Trigger isolated component/module reviews on the `feature.design.md` document. Supports **two passes**: (1) approve architecture and marketplace picks, (2) delta-review after `/plan-install-deps` with newly installed package rules.

## Review execution mode

**Default: inline.** Execute the review in this chat: discover affected components/modules, read each relevant `sdlc/{stage}.review.md` (and aggregates if present), write review artifacts under the session `reviews/` folder, then continue with apply-findings / lifecycle completion steps in this same command file.

**Sidecar (opt-in only):** Use the Sidecar Architecture flow below ONLY if the user's prompt explicitly includes `using sidecar` or `using ai-runner sidecar`. If ai-runner is not running and sidecar was requested, offer Manual/inline fallback.

### Sidecar path (opt-in)

When using sidecar, the `tm-rule-enforcer` skill runs in a **separate ai-runner container**. Your job is to:
1. **Trigger** the review by updating `lifecycle.json`
2. **Wait** by polling (sleep + read file) until ai-runner completes
3. **Apply** the findings that ai-runner generates

```
┌─────────────────────┐         ┌─────────────────────┐
│   Cursor Chat       │         │   ai-runner         │
│   (this session)    │         │   (sidecar)         │
├─────────────────────┤         ├─────────────────────┤
│ 1. Update lifecycle │────────▶│ Watches lifecycle   │
│    status=in_progress         │ Detects change      │
│                     │         │                     │
│ 2. Sleep & poll     │         │ Runs tm-rule-enforcer│
│    (read lifecycle) │         │ - Discovers prompts │
│    ...waiting...    │         │ - Runs each review  │
│    ...waiting...    │         │ - Creates artifacts │
│                     │◀────────│ Updates lifecycle   │
│ 3. Detect complete  │         │ status=artifacts_ready
│                     │         │                     │
│ 4. Read artifacts   │         │                     │
│ 5. Apply findings   │         │                     │
└─────────────────────┘         └─────────────────────┘
```

## Workflow Position

```
/plan-arch
     ↓
[/plan-arch-review]  # 1st OR 2nd pass  ←── YOU ARE HERE
     ↓
  if 1st pass AND marketplace_installs_pending non-empty → /plan-install-deps
  else → /plan-tasks
```

After `/plan-install-deps`, the user runs `/plan-arch-review` again as the **2nd pass** (with newly installed component/module rules), then proceeds to `/plan-tasks`.

When the 1st pass finds **no** marketplace installs, set `planning.install_deps` to `skipped` and proceed directly to `/plan-tasks`.

## Pass detection

Read `lifecycle.json` and determine which pass this invocation is:

| Pass | Condition |
|------|-----------|
| **1st pass** | `stages["planning.install_deps"].status` is `not_started` (or missing) **AND** `stages["planning.architecture"].review.passes_completed` is `0` or missing (or install not complete/skipped) |
| **2nd pass** | `stages["planning.install_deps"].status` is `complete` **OR** `skipped` |

**2nd-pass review posture (delta review):**
- Re-read registries and newly installed component/module rules (after `/plan-install-deps` + `thonnas ai sync`)
- Treat as a **delta** against the already-approved design: refine gaps, residual wiring, strategy compliance with installed packages
- Do **not** casually overturn approved marketplace picks unless there is a clear blocker (incompatibility, missing capability, security/convention violation)

Announce the detected pass to the user before running reviews:

```
🔎 Architecture review pass: {1st|2nd}
   install_deps.status={status} | passes_completed={n}
```

## Marketplace-first posture (BOTH passes — highest-priority rule)

Reusing discovered marketplace packages over building custom is the core purpose of Thonnas. Marketplace picks recorded by `/plan-arch` carry a **very high weight** in this review, on the 1st pass as much as the 2nd.

- **Never replace, drop, or downgrade a marketplace pick on inference.** A pick may only be rejected for a **verified blocker**: you read the package's actual manifest/source/published metadata (via marketplace MCP, `thonnas` CLI, or installed files) and cite the exact evidence (file + field/line) in the finding. "I could not verify X", "X looks unresolved", or "the dependency name differs from what we have installed" is **not** a blocker.
- **A module's declared dependencies are part of the pick, not a compatibility risk.** If a picked module lists a dependency (e.g. `tm-user-count` → `@thonnas/api-go`), that package is installed transitively by `/plan-install-deps`. Do NOT remap it to an already-installed local equivalent (e.g. `api-nest`), do NOT remove it from `marketplace_installs_pending`, and do NOT mark it a "compatibility blocker" unless a verified conflict exists (cite it). Keep it in the Selection Decision Table as `marketplace` with its parent module noted.
- **Unverifiable ≠ rejected.** If you cannot confirm something about a picked package, keep the pick, record an **open question** in the design, and let `/plan-install-deps` + pass 2 verify against the installed package. Never resolve uncertainty by falling back to `local` / `build`.
- **Build-over-reuse requires user sign-off.** If a review would flip any `marketplace` resolution to `local`, `new-component`, or `build`, mark it **CRITICAL**, do NOT apply it automatically in Step 4, and surface it to the user with the verified evidence and the reuse alternative (e.g. extending the module via its declared extension mechanisms) before changing the design.
- **Prefer extending over replacing.** Gaps between a picked module and the feature (missing UI slot, extra endpoint, new strategy) are resolved by the module's extension mechanisms or by thin glue around it — not by discarding the module and hand-writing its logic.
- **Row validity:** Selection Decision Table rows must resolve to `local`, `marketplace`, `new-component` or `build`. If a row seems invalid (e.g. "unresolved"), fix it by resolving it to the correct value **consistent with the existing pick** — never by switching to a different strategy provider.

## Prerequisites

- `feature.design.md` exists in the session folder (generated by `/plan-arch`)
- **1st pass:** `lifecycle.json` shows `stages["planning.architecture"].status: drafted`
- **2nd pass:** `stages["planning.install_deps"].status` is `complete` or `skipped` (and architecture was previously reviewed / drafted)
- **ai-runner container** — required only for sidecar mode (`using sidecar` / `using ai-runner sidecar`)

## Model preference

When using sidecar, the ai-runner reads `components/ai-runner-thonnas/src/modules/tm-session-lifecycle/thonnas-config.json` and uses the model from `lifecycle_stage_providers.planning.architecture` for this stage automatically — no action needed. Inline mode uses the current chat model.

## Soft Enforcement Check

**Before proceeding, check the lifecycle state:**

1. Read `lifecycle.json` from the current session
2. Detect pass (see Pass detection above)
3. **1st pass:** verify `stages["planning.architecture"].status === 'drafted'`
4. **2nd pass:** verify `stages["planning.install_deps"].status` is `'complete'` or `'skipped'`

**If prerequisites are NOT met:**

Display this warning:

```
⚠️ WARNING: Prerequisites Not Met

Architecture review prerequisites failed for {1st|2nd} pass.
Architecture status: {actual-architecture-status}
install_deps status: {actual-install-deps-status}
passes_completed: {n}

Impact of proceeding:
- Reviews may be based on incomplete/missing design document
- Strategy compliance checks may find false positives
- Marketplace pending list / next-step routing may be wrong
- You may need to re-run reviews after completing the design or installs

Do you want to continue anyway? (The deviation will be logged)
```

If user continues, record the deviation in `lifecycle.json`:
```json
{
  "deviations": [
    {
      "timestamp": "{ISO-timestamp}",
      "from_stage": "planning.architecture",
      "to_stage": "planning.architecture",
      "expected_status": "{drafted|install_deps complete/skipped}",
      "actual_status": "{actual-status}",
      "user_acknowledged": true
    }
  ]
}
```

## Execution Steps

### Step 0: Choose execution mode and detect pass

1. Inspect the user's prompt for the exact phrases `using sidecar` or `using ai-runner sidecar`.
2. Read `lifecycle.json` and detect **1st** vs **2nd** pass (see Pass detection).
3. **If neither sidecar phrase is present → Inline path (default).** Skip Sidecar Steps 1–2; run Inline Steps A–C, then continue from Step 3.
4. **If either phrase is present → Sidecar path.** Run Sidecar Steps 1–2. If ai-runner is not running, offer Manual/inline fallback and proceed with the Inline path.

### Inline Steps A–C: Run reviews in this chat (DEFAULT)

**Do these instead of Sidecar Steps 1–2 when in inline mode.**

#### A. Mark review started

Update `lifecycle.json` (read existing first; write complete file; use dot-notation stage keys):

1. Set `updated_at` to current ISO timestamp
2. Set `stages["planning.architecture"].review.status` to `"in_progress"`
3. Set `stages["planning.architecture"].review.started_at` to current ISO timestamp
4. Append history entry with `"action": "review_triggered"`, `"actor": "chat"`, and a note of the pass number (e.g. `"note": "pass 1"` or `"pass 2"`)

#### B. Discover and execute reviews

1. Discover affected components/modules for the session (registries, feature scope, installed packages).
2. **2nd pass only:** Re-read updated registries and rules for packages installed by `/plan-install-deps`; include residual/gap inventory if present (`changes/planning.install_deps.inventory.md`).
3. For each relevant source, read `sdlc/planning.architecture.review.md` (and any aggregates if present under generated/rules/aggregates).
   **Strategy rules hook:** apply every aggregated rule file named `strategy--*` whose `Strategy rule:` banner line (first body line; its `stages:` list mirrors the source frontmatter) lists this stage (`plan-arch-review`) or `all`. These files exist only in projects where the strategy is active, so their absence means nothing applies.
4. **2nd pass only — finalize Module Extension Plans:** for every module in Section 1's Module
   Selection Table (now actually installed), replace Section 3a's `TBD` placeholder with a real
   plan: read the module's actual installed source and its `sdlc/
   planning.architecture.review.md` contribution for declared extension mechanisms (custom
   attributes, plugin hooks, config, etc.), then write what will concretely change, which
   mechanism it uses, and an effort estimate. If a module turns out not to need any changes
   after all, say so explicitly — don't leave the placeholder un-replaced. This is a normal
   finding to apply in Step 4 below, not a separate pass.
5. Run each review **in this chat** against `feature.design.md`, focusing on architecture concerns:
   - Strategy selection cascade / Selection Decision Table completeness
   - Strategy compliance and naming conventions
   - **Implementation-agnostic strategies:** reject (CRITICAL) any strategy key with an appended vendor/product suffix, and any requirement that names a technology or vendor which is not an installed or selected package. Each strategy for new custom modules must state its purpose, the stories/ACs it serves, and its required properties (stage C's strategy-needs table). Reusing an already-installed variant is correct; introducing a second implementation of an installed strategy needs justification. A needed capability with no catalog strategy must be a flagged new-strategy proposal, not a vendor-flavored key.
   - Section completeness of the design document
   - Custom-code justifications for `build` resolutions
   - **2nd pass:** Section 3a has no remaining `TBD` entries (see item 4 above)
   - **Module ownership:** reject plans that alter unrelated modules for a custom need; residual/custom work belongs in the owning module or a new project-level (non-`tm-*`) module — not e.g. `tm-user` for online-user-count UI. New modules must document ownership and responsibilities (in-scope / out-of-scope) for future development.
   - **Journey-coverage compliance (AC-11.1, AC-11.2):** for every journey Stage A's step 2a
     queried `marketplace_search` for, confirm `feature.design.md` records per-journey
     **step-level** coverage (covered vs. missing step ids) — not a single fuzzy score — and,
     for any journey with partial coverage, a "reuse the covered steps, build the missing steps"
     framing rather than a collapsed binary reuse/build choice. Flag either gap as a finding
     using this file's existing severity convention; a journey design doc query is not itself a
     new review category, this is the normal architecture-review check applied to AC-11's output.
   - **Marketplace-first check (both passes):** for every feature requirement, confirm that any discovered/picked marketplace module covering it is actually used. Flag (CRITICAL) any design that builds custom logic for a capability a picked module already provides, or that drops a picked module or its declared dependencies. Apply the "Marketplace-first posture" rules above to every finding.
   - **2nd pass:** delta only — refine design/gaps against installed packages; do not casually overturn approved marketplace picks unless blockers
6. Write the same artifact layout the sidecar would produce under `reviews/planning.architecture/`:
   - Per-component/module review markdown artifacts
   - `review-summary.md` (counts, pass/fail, findings by severity; include Provider Errors section only if applicable)
   - `apply-reviews.tasks.md` (one task per review with findings; "No Action Needed" for passes)
7. Set `stages["planning.architecture"].review.status` to `"artifacts_ready"` when artifacts are written (so Step 3+ proceed unchanged).

Inform the user:

```
📋 Running architecture reviews inline in this chat ({1st|2nd} pass)...
Discovering prompts → reviewing feature.design.md → writing reviews/planning.architecture/
```

#### C. Continue

Proceed to Step 3 (Read Review Artifacts and Benchmark). Do **not** poll or wait for ai-runner.

---

### Sidecar Step 1: Trigger tm-rule-enforcer (WHEN USING SIDECAR)

**Only when the user explicitly requested sidecar.** Update `lifecycle.json` to trigger the review in the ai-runner sidecar.

**⚠️ CRITICAL: Read the EXISTING lifecycle.json first, then update these specific fields while preserving ALL other fields. Write the COMPLETE file back — do NOT write a partial JSON. The `stages` keys MUST use dot-notation (`"planning.architecture"`) NOT nested objects (`"planning": { "architecture": ... }`).**

Fields to update:
1. Set `updated_at` to current ISO timestamp
2. Set `stages["planning.architecture"].review.status` to `"in_progress"`
3. Set `stages["planning.architecture"].review.started_at` to current ISO timestamp
4. Append a new history entry (include pass number in note if the schema allows a free-form note field; otherwise encode in a comment to the user and keep history action as `review_triggered`)

Example of the `stages` section after update (showing only the changed stage):
```json
{
  "stages": {
    "planning.architecture": {
      "status": "drafted",
      "started_at": "{same}",
      "drafted_at": "{same}",
      "review": {
        "status": "in_progress",
        "started_at": "{NEW ISO-timestamp}",
        "passes_completed": 0
      }
    },
    "planning.install_deps": {
      "status": "not_started",
      "packages": [],
      "review": { "status": "not_started" }
    },
    "planning.tasks": {
      "status": "not_started",
      "review": { "status": "not_started" }
    },
    "coding": {
      "status": "not_started",
      "review": { "status": "not_started" },
      "phases": {}
    }
  }
}
```

New history entry to append:
```json
{
  "timestamp": "{ISO-timestamp}",
  "stage": "planning.architecture",
  "action": "review_triggered",
  "actor": "chat",
  "note": "pass {1|2}"
}
```

**After updating the file, inform the user:**

```
🚀 Architecture review triggered ({1st|2nd} pass)! The ai-runner sidecar will now:
1. Discover all planning.architecture.review.md prompts
2. Run each prompt in isolation against feature.design.md
3. Check strategy compliance, naming conventions, and section completeness
4. Generate review artifacts in reviews/planning.architecture/
5. Update lifecycle.json when complete

⏳ Polling for completion...
```

### Sidecar Step 2: Wait for Reviews to Complete (WHEN USING SIDECAR)

**You MUST use shell sleep commands to poll. DO NOT skip this step when on the sidecar path.**

**Polling procedure:**

```bash
# Poll every 5 seconds, max 60 attempts (5 minutes)
```

1. Execute `sleep 5` shell command
2. Read **both** files from the session directory:
   - `lifecycle.json` - to check overall completion status
   - `progress.json` - to show detailed review progress
3. **Check for early sidecar failure** (CRITICAL — do this EVERY poll cycle):
   - Run: `docker logs ai-runner-thonnas --since 5m 2>&1 | grep -i "Execution completed: failed"`
   - If the output contains `Execution completed: failed`, the sidecar has already crashed. **Stop polling immediately.**
   - Read the last 30 lines of `docker logs ai-runner-thonnas` to extract the error message (often a Zod parse error or similar).
   - Display the error to the user and offer Inline (I) fallback — do NOT continue polling for 5 minutes.
4. Check `stages["planning.architecture"].review.status` in lifecycle.json
5. If status is `'artifacts_ready'` → Proceed to Step 3
6. If status is still `'in_progress'` → Show progress and repeat from step 1
7. Track attempt count (max 60 attempts = 5 minutes)

**Progress display format (read from `progress.json`):**

The `progress.json` file contains detailed progress:
```json
{
  "stage": "planning.architecture",
  "total": 4,
  "completed": 2,
  "failed": 0,
  "items": [
    { "name": "architecture-thonnas", "status": "completed", "passed": true, "durationMs": 3200 },
    { "name": "project-management", "status": "completed", "passed": true, "durationMs": 4500 },
    { "name": "api-nest", "status": "in_progress" },
    { "name": "web-angular", "status": "pending" }
  ]
}
```

**While waiting, show progress every poll:**
```
⏳ Architecture reviews in progress... 2/4 (50%) - 20s elapsed
   ✅ architecture-thonnas (3.2s) — strategy compliance
   ✅ project-management (4.5s) — section completeness
   🔄 api-nest (in progress) — NestJS patterns
   ⏳ web-angular (pending) — Angular patterns
```

**Status icons:**
- ⏳ = pending
- 🔄 = in_progress
- ✅ = completed (passed)
- ⚠️ = completed (with findings)
- ❌ = failed

**If sidecar failure detected (early exit):**

```
❌ SIDECAR FAILED: tm-rule-enforcer / tm-session-lifecycle execution completed with failure

Error from logs:
  {paste the relevant error lines from docker logs}

The sidecar crashed before completing. Likely causes:
1. lifecycle.json schema validation error (e.g. invalid enum value in history entries)
2. LLM provider error (chunk-parse-error, token limit)
3. Missing required files or invalid session state

Options:
- [I] Inline - Run reviews inline in this chat (fallback mode)
- [A] Abort - Stop and investigate / fix lifecycle.json
```

**If max attempts reached (timeout after 5 minutes):**

```
⚠️ TIMEOUT: Architecture review did not complete within 5 minutes

Possible causes:
1. ai-runner container is not running
2. tm-rule-enforcer skill encountered an error (check: `docker logs ai-runner-thonnas --since 5m 2>&1 | grep -i "completed: failed"`)
3. Network/file system issue

Troubleshooting:
1. Check ai-runner logs: docker logs ai-runner-thonnas
2. Verify ai-runner is running: docker ps | grep ai-runner
3. Check lifecycle.json for error messages

Options:
- [R] Retry - Continue polling for another 5 minutes
- [I] Inline - Run reviews inline in this chat (fallback mode)
- [A] Abort - Stop and investigate

What would you like to do?
```

**If user chooses Inline (I) fallback:**
- Follow Inline Steps A–C above (discover prompts, run reviews in chat, write artifacts)
- Continue to Step 3

### Step 3: Read Review Artifacts and Benchmark

Once `review.status === 'artifacts_ready'` (or artifacts were just written inline):

1. Read `reviews/planning.architecture/review-summary.md`
2. Read `reviews/planning.architecture/apply-reviews.tasks.md`
3. Read `benchmark.json` (if exists) for performance data

**⚠️ IMPORTANT: Check for Provider Errors Before Applying Findings**

The `review-summary.md` may contain a "Provider Errors" section at the top. If it does:
- Components with `llm-provider-error` or `llm-timeout` were **NOT actually reviewed**
- Components with `chunk-parse-error` were sent to the LLM but the response didn't include their section — try re-running with `REVIEW_CHUNK_SIZE=1` (sidecar)
- Do NOT attempt to "address findings" for errored components — the LLM never ran (or parse failed)
- Instead, show the user the error and offer troubleshooting guidance:

```
⛔ LLM Provider Error — {N} component(s) could not be reviewed

The review executor's LLM provider returned errors:
{error messages from review-summary.md}

The review did NOT run for these components. This is NOT a code issue — it's an infrastructure issue.

Troubleshooting (sidecar mode):
1. Check cursor-cli-agent logs: docker logs cursor-cli-agent
2. Verify cursor-cli-agent health: curl http://localhost:8083/health
3. Common causes:
   - "Workspace Trust Required" → Ensure -f flag is set in server.ts
   - Authentication expired → Re-authenticate cursor-cli-agent
   - Container not running → docker compose up -d cursor-cli

After fixing, re-run /plan-arch-review to get actual review results.
```

If only some components errored and others have real findings, apply the real findings normally and note the errored components need re-review.

**Display summary to user (when no errors):**

```
📋 Architecture Review Complete (executor: {inline chat | ai-runner sidecar}) — {1st|2nd} pass

Components Reviewed: {count}
- architecture-thonnas: {passed|X findings} (strategy compliance)
- project-management: {passed|X findings} (section completeness)
- {component}: {passed|X findings}

Total Findings: {count}
- Critical: {count}
- Important: {count}
- Nice-to-have: {count}

Key Focus Areas:
- Strategy selection cascade validated: {yes/no}
- Section completeness: {adequate/gaps}
- Custom code justifications: {adequate/missing}
- Marketplace resolutions (1st pass): {count} pending install
```

**If `benchmark.json` exists, show performance summary:**

```
📊 Performance Benchmark
━━━━━━━━━━━━━━━━━━━━━━━━
Total time:     {total_ms} ({total}s)
LLM provider:   {llm_provider} | Model: {model} | Concurrency: {concurrency}

Phase breakdown:
  Discovery:    {discovery_ms}
  Prompt load:  {prompt_loading_ms}
  LLM calls:    {llm_total_ms} (sum of all)
  Write files:  {write_results_ms}

Review statistics (n={total_reviews}):
  Average:      {avg_review_ms}
  Min/Max:      {min_review_ms} / {max_review_ms}
  P50/P95:      {p50_review_ms} / {p95_review_ms}

Estimate for 30 reviews: ~{estimate}
```

This benchmark data helps identify bottlenecks and estimate time for larger projects.

### Step 4: Execute Apply Reviews Tasks

**This step happens IN THIS CHAT SESSION** (after inline or sidecar reviews).

**If there are findings to apply:**

Read `apply-reviews.tasks.md` and execute each task:

For each task with findings:
1. Read the corresponding review artifact
2. Apply the recommendations to `feature.design.md`
3. Mark the task as complete in `apply-reviews.tasks.md`

**IMPORTANT:** Execute these within the chat session so file changes are tracked by the IDE.

**Both passes:** Do not apply any finding that removes or replaces a marketplace resolution (or its declared dependencies) without the verified evidence and user sign-off required by "Marketplace-first posture". Instead, record the finding as an open question and keep the pick.

**2nd pass:** Prefer refining residual gaps / wiring notes over overturning Selection Decision Table marketplace resolutions unless a finding is a clear blocker.

When applying findings, enforce **module ownership**: do not accept edits that push feature-specific UI/logic into unrelated modules; prefer the owning `tm-*` module or a new project-level (non-`tm-*`) module. Require new modules to document ownership and responsibilities for future development.

**For tasks marked "No Action Needed":**
- Skip (review passed)

### Step 5: Generate Changes Log

Create (or update on 2nd pass) `changes/planning.architecture.changes.md`:

```markdown
# Architecture Review Changes

**Session:** {session-id}
**Reviewed:** {timestamp}
**Pass:** {1|2}
**Review executor:** {inline chat | ai-runner sidecar (tm-rule-enforcer)}

## Summary

- Reviews executed: {count}
- Changes applied: {count}
- No action needed: {count}

## Changes Applied

### From architecture-thonnas Review (Strategy Compliance)

- **Finding F-001**: {description}
  - **Action taken**: {what was changed}
  - **Section affected**: {which design doc section}

### From project-management Review (Section Completeness)

- **Finding F-002**: {description}
  - **Action taken**: {what was changed}
  - **Section affected**: {which design doc section}

{continue for each applied change}

## Reviews Passed (No Changes)

- {component}: Review passed with no findings
```

### Step 5b: Populate marketplace install metadata (1st pass)

**On 1st pass only — before / as part of lifecycle completion:**

1. Read the **Selection Decision Table** in `feature.design.md` (after applying findings).
2. Collect package names whose **Resolution** is marketplace install (e.g. `@thonnas/tm-user-count`). Use the Component/Module column package identifier when available.
3. Update `lifecycle.json` metadata:
   - Set `metadata.marketplace_installs_pending` to that array of package name strings
   - If **none**, set `metadata.marketplace_installs_pending` to `[]` and set:

```json
"planning.install_deps": {
  "status": "skipped",
  "reason": "no_marketplace_installs",
  "packages": [],
  "review": { "status": "not_started" }
}
```

4. If pending is non-empty, leave `stages["planning.install_deps"].status` as `not_started` (do not mark complete).

**2nd pass:** Do not re-derive pending installs from the table to re-queue installs. Pending should already be cleared by `/plan-install-deps`; only adjust design/inventory if residual work changed.

### Step 6: Update Lifecycle State

Update `lifecycle.json` to mark this review pass as complete.

**⚠️ CRITICAL: Read the EXISTING lifecycle.json first, then update these specific fields while preserving ALL other fields. Write the COMPLETE file back.**

Fields to update:
1. Set `updated_at` to current ISO timestamp
2. Set `stages["planning.architecture"].review.status` to `"complete"`
3. Set `stages["planning.architecture"].review.completed_at` to current ISO timestamp
4. Set `stages["planning.architecture"].review.artifacts_count` to the number of review artifacts
5. **Increment** `stages["planning.architecture"].review.passes_completed` (set to `1` after first successful pass, `2` after second)
6. Ensure marketplace / install_deps fields from Step 5b are written (1st pass)
7. Append a new history entry with pass number in the note

Example of the `stages["planning.architecture"]` section after **1st pass** update:
```json
{
  "planning.architecture": {
    "status": "drafted",
    "started_at": "{same}",
    "drafted_at": "{same}",
    "review": {
      "status": "complete",
      "started_at": "{same}",
      "completed_at": "{NEW ISO-timestamp}",
      "artifacts_count": 5,
      "passes_completed": 1
    }
  }
}
```

New history entry to append:
```json
{
  "timestamp": "{ISO-timestamp}",
  "stage": "planning.architecture",
  "action": "review_applied",
  "actor": "chat",
  "note": "pass {1|2}"
}
```

### Step 7: Git commit checkpoint

**1st pass — required after successful completion (artifacts applied + lifecycle updated):**

Create a git commit checkpoint for architecture approval (design + lifecycle + related review artifacts as appropriate). Message like:

```
docs: approve architecture after plan-arch-review (pass 1)
```

- Include `feature.design.md`, `lifecycle.json`, and relevant `reviews/` / `changes/` artifacts for this session when they changed.
- **Skip inventing a commit if nothing changed**; still instruct the user that the checkpoint intent is architecture approval after pass 1, and that they should commit before `/plan-install-deps` if anything remains uncommitted.
- Follow normal git safety: only on allowed branches (`feature/*`, `feat/*`, `bugfix/*`, `fix/*`, `hotfix/*`); never commit on `main`/`dev`; do not push unless asked.

**2nd pass:** Commit **only if** `feature.design.md` or residual inventory changed meaningfully. Suggested message:

```
docs: refine architecture after plan-arch-review (pass 2)
```

If nothing meaningful changed on 2nd pass, skip the commit and say so.

### Step 8: Instruct User on Next Steps

**If 1st pass AND `metadata.marketplace_installs_pending` is non-empty:**

```
✅ Architecture review complete (pass 1)!

📋 Review Summary:
- {X} components reviewed
- {Y} findings addressed
- {Z} reviews passed without changes
- Marketplace packages pending install: {package-list}

📁 Artifacts:
- Review summary: reviews/planning.architecture/review-summary.md
- Changes log: changes/planning.architecture.changes.md

🚀 Next Steps:
1. Review the changes made to feature.design.md
2. Run `/plan-install-deps` to install approved marketplace packages
3. Then run `/plan-arch-review` again (pass 2) with newly installed package rules
4. After pass 2, run `/plan-tasks`

Session: {session-path}
```

**If 1st pass AND pending installs empty (install_deps skipped) — OR 2nd pass complete:**

```
✅ Architecture review complete (pass {1|2})!

📋 Review Summary:
- {X} components reviewed
- {Y} findings addressed
- {Z} reviews passed without changes
- Marketplace installs: {none / already installed / skipped}

📁 Artifacts:
- Review summary: reviews/planning.architecture/review-summary.md
- Changes log: changes/planning.architecture.changes.md

🚀 Next Steps:
1. Review the changes made to feature.design.md
2. Make any additional manual adjustments
3. Run `/plan-tasks` to generate implementation task files

Session: {session-path}
```

**If there are critical findings the user chose not to address:**

```
⚠️ Architecture review complete (pass {1|2}) with unaddressed critical findings

The following critical findings were not addressed:
- {F-XXX}: {description}

Next step routing is unchanged:
- 1st pass + pending marketplace installs → `/plan-install-deps`, then 2nd `/plan-arch-review`
- Otherwise → `/plan-tasks`

Be aware that:
- Task breakdowns may be based on non-compliant architecture
- Strategy mismatches may cause implementation issues
- These issues may require rework during coding phase
```

## What This Command Does NOT Do

- ❌ In **sidecar mode only**: run reviews in this chat before artifacts are ready / skip polling (MUST wait for sidecar, or fall back to inline)
- ❌ Install marketplace packages (that's `/plan-install-deps`)
- ❌ Generate task breakdowns (that's `/plan-tasks`)
- ❌ Proceed to next stage automatically
- ❌ Block progress on critical findings (human decides)
- ❌ Invent findings if reviews pass
- ❌ Overturn marketplace picks (1st or 2nd pass) on inference, or remove a picked module's declared dependencies from pending installs, without a verified, cited blocker and user sign-off
- ❌ Replace a picked module with hand-written/custom logic or a different local provider because a dependency or strategy name looks unfamiliar
- ❌ Accept designs that stuff feature code into unrelated modules (e.g. online-user-count into `tm-user`); require correct module ownership or a new project-level module with ownership/responsibilities documented
- ❌ Complete 2nd pass with any Section 3a Module Extension Plan still marked `TBD` — finalize every one, even when the answer turns out to be "no changes needed"

## Pass-Through Behavior

**If all reviews pass with no findings:**

1. Review artifacts will have `status: "passed"` and `findings: []`
2. `apply-reviews.tasks.md` will have "no action needed" entries
3. No changes will be made to `feature.design.md` (except metadata/lifecycle updates from Step 5b / Step 6)
4. Still populate `marketplace_installs_pending` from the Selection Decision Table on 1st pass
5. Proceed directly to git checkpoint (1st pass) and "Next Steps" message

**Do NOT invent findings just to have something to report.**

## Quick Reference: Polling Code Pattern (sidecar mode only)

```bash
# Use shell to sleep between polls
sleep 5
```

Then read lifecycle.json and check status. Repeat until:
- `review.status === 'artifacts_ready'` (success)
- 60 attempts reached (timeout → offer fallback)

