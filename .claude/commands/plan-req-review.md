---
description: Run isolated component reviews on the requirements document
---
# /plan-req-review - Requirements Review Command

Trigger isolated component/module reviews on the `feature.md` document.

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
/plan-req
     ↓
[/plan-req-review] ←── YOU ARE HERE
     ↓
/plan-arch
     ↓
...
```

**Note (AC-10.3):** this command's journey-reuse check (Step B item 3a) is an additive field/
check on the existing requirements-review stage — no new top-level SDLC stage is introduced.

## Prerequisites

- `feature.md` exists in the session folder
- `lifecycle.json` shows `stages.planning.requirements.status: drafted`
- **ai-runner container** — required only for sidecar mode (`using sidecar` / `using ai-runner sidecar`)

## Model preference

When using sidecar, the ai-runner reads `components/ai-runner-thonnas/src/modules/tm-session-lifecycle/thonnas-config.json` and uses the model from `lifecycle_stage_providers.planning.requirements` for this stage automatically — no action needed. Inline mode uses the current chat model.

## Soft Enforcement Check

**Before proceeding, check the lifecycle state:**

1. Read `lifecycle.json` from the current session
2. Verify `stages.planning.requirements.status === 'drafted'`

**If status is NOT 'drafted':**

Display this warning:

```
⚠️ WARNING: Prerequisites Not Met

The requirements document is not marked as drafted.
Current status: {actual-status}

Impact of proceeding:
- Reviews may be based on incomplete/missing requirements document
- Findings may not be applicable once requirements are finalized
- You may need to re-run reviews after drafting requirements

Do you want to continue anyway? (The deviation will be logged)
```

If user continues, record the deviation in `lifecycle.json`:
```json
{
  "deviations": [
    {
      "timestamp": "{ISO-timestamp}",
      "from_stage": "planning.requirements",
      "to_stage": "planning.requirements",
      "expected_status": "drafted",
      "actual_status": "{actual-status}",
      "user_acknowledged": true
    }
  ]
}
```

## Execution Steps

### Step 0: Choose execution mode

1. Inspect the user's prompt for the exact phrases `using sidecar` or `using ai-runner sidecar`.
2. **If neither phrase is present → Inline path (default).** Skip Sidecar Steps 1–2; run Inline Steps A–C, then continue from Step 3.
3. **If either phrase is present → Sidecar path.** Run Sidecar Steps 1–2. If ai-runner is not running, offer Manual/inline fallback and proceed with the Inline path.

### Inline Steps A–C: Run reviews in this chat (DEFAULT)

**Do these instead of Sidecar Steps 1–2 when in inline mode.**

#### A. Mark review started

Update `lifecycle.json` (read existing first; write complete file; use dot-notation stage keys):

1. Set `updated_at` to current ISO timestamp
2. Set `stages["planning.requirements"].review.status` to `"in_progress"`
3. Set `stages["planning.requirements"].review.started_at` to current ISO timestamp
4. Append history entry with `"action": "review_triggered"`, `"actor": "chat"`

#### B. Discover and execute reviews

1. Discover affected components/modules for the session (registries, feature scope, installed packages).
2. For each relevant source, read `sdlc/planning.requirements.review.md` (and any aggregates if present under generated/rules/aggregates).
   **Strategy rules hook:** apply every aggregated rule file named `strategy--*` whose `Strategy rule:` banner line (first body line; its `stages:` list mirrors the source frontmatter) lists this stage (`plan-req-review`) or `all`. These files exist only in projects where the strategy is active, so their absence means nothing applies.
3. Run each review **in this chat** against `feature.md`.
3a. **Additive check (no new stage, no new document — AC-10.2):** for every journey in
    `feature.md`'s User Journeys section whose `**Possible use_case_ids:**` line is non-empty
    (not `none identified yet`), search every reachable `thonnas-journeys.json` for a matching
    id. If found, add a finding — same severity convention as every other finding in this
    command, not a new tier — asking the author to confirm reuse or explicitly reject it before
    `/plan-arch` proceeds, so planning doesn't silently duplicate a journey that already exists.
    A match with no `use_case_ids` set, or `use_case_ids: none identified yet`, needs no finding.
4. Write the same artifact layout the sidecar would produce under `reviews/planning.requirements/`:
   - Per-component/module review markdown artifacts
   - `review-summary.md` (counts, pass/fail, findings by severity; include Provider Errors section only if applicable)
   - `apply-reviews.tasks.md` (one task per review with findings; "No Action Needed" for passes)
5. Set `stages["planning.requirements"].review.status` to `"artifacts_ready"` when artifacts are written (so Step 3+ proceed unchanged).

Inform the user:

```
📋 Running requirements reviews inline in this chat...
Discovering prompts → reviewing feature.md → writing reviews/planning.requirements/
```

#### C. Continue

Proceed to Step 3 (Read Review Artifacts and Benchmark). Do **not** poll or wait for ai-runner.

---

### Sidecar Step 1: Trigger tm-rule-enforcer (WHEN USING SIDECAR)

**Only when the user explicitly requested sidecar.** Update `lifecycle.json` to trigger the review in the ai-runner sidecar.

**⚠️ CRITICAL: Read the EXISTING lifecycle.json first, then update these specific fields while preserving ALL other fields. Write the COMPLETE file back — do NOT write a partial JSON. The `stages` keys MUST use dot-notation (`"planning.requirements"`) NOT nested objects (`"planning": { "requirements": ... }`).**

Fields to update:
1. Set `updated_at` to current ISO timestamp
2. Set `stages["planning.requirements"].review.status` to `"in_progress"`
3. Set `stages["planning.requirements"].review.started_at` to current ISO timestamp
4. Append a new history entry

Example of the `stages` section after update (showing only the changed stage):
```json
{
  "stages": {
    "planning.requirements": {
      "status": "drafted",
      "started_at": "{same}",
      "drafted_at": "{same}",
      "review": {
        "status": "in_progress",
        "started_at": "{NEW ISO-timestamp}"
      }
    },
    "planning.architecture": {
      "status": "not_started",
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
  "stage": "planning.requirements",
  "action": "review_triggered",
  "actor": "chat"
}
```

**After updating the file, inform the user:**

```
🚀 Review triggered! The ai-runner sidecar will now:
1. Discover all planning.requirements.review.md prompts
2. Run each prompt in isolation against feature.md
3. Generate review artifacts in reviews/planning.requirements/
4. Update lifecycle.json when complete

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
4. Check `stages.planning.requirements.review.status` in lifecycle.json
5. If status is `'artifacts_ready'` → Proceed to Step 3
6. If status is still `'in_progress'` → Show progress and repeat from step 1
7. Track attempt count (max 60 attempts = 5 minutes)

**Progress display format (read from `progress.json`):**

The `progress.json` file contains detailed progress:
```json
{
  "stage": "planning.requirements",
  "total": 10,
  "completed": 3,
  "failed": 0,
  "items": [
    { "name": "api-nest", "status": "completed", "passed": true, "durationMs": 2500 },
    { "name": "web-angular", "status": "in_progress" },
    { "name": "mobile-flutter", "status": "pending" }
  ]
}
```

**While waiting, show progress every poll:**
```
⏳ Reviews in progress... 3/10 (30%) - 15s elapsed
   ✅ api-nest (2.5s)
   ✅ architecture-thonnas (3.1s)
   ✅ project-management (4.2s)
   🔄 web-angular (in progress)
   ⏳ mobile-flutter (pending)
   ...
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
⚠️ TIMEOUT: Review did not complete within 5 minutes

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

1. Read `reviews/planning.requirements/review-summary.md`
2. Read `reviews/planning.requirements/apply-reviews.tasks.md`
3. Read `benchmark.json` (if exists) for performance data

**⚠️ IMPORTANT: Check for Provider Errors Before Applying Findings**

The `review-summary.md` may contain a "Provider Errors" section at the top. If it does:
- Components with `llm-provider-error` or `llm-timeout` were **NOT actually reviewed**
- Do NOT attempt to "address findings" for errored components — the LLM never ran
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

After fixing, re-run /plan-req-review to get actual review results.
```

If only some components errored and others have real findings, apply the real findings normally and note the errored components need re-review.

**Display summary to user (when no errors):**

```
📋 Review Complete (executor: {inline chat | ai-runner sidecar})

Components Reviewed: {count}
- {component-1}: {passed|X findings}
- {component-2}: {passed|X findings}

Total Findings: {count}
- Critical: {count}
- Important: {count}  
- Nice-to-have: {count}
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
2. Apply the recommendations to `feature.md`
3. Mark the task as complete in `apply-reviews.tasks.md`

**IMPORTANT:** Execute these within the chat session so file changes are tracked by the IDE.

**For tasks marked "No Action Needed":**
- Skip (review passed)

### Step 5: Generate Changes Log

Create `changes/planning.requirements.changes.md`:

```markdown
# Requirements Review Changes

**Session:** {session-id}
**Reviewed:** {timestamp}
**Review executor:** {inline chat | ai-runner sidecar (tm-rule-enforcer)}

## Summary

- Reviews executed: {count}
- Changes applied: {count}
- No action needed: {count}

## Changes Applied

### From {component-name} Review

- **Finding F-001**: {description}
  - **Action taken**: {what was changed}
  - **Location**: {file:line or section}

### From {another-component} Review

{continue for each applied change}

## Reviews Passed (No Changes)

- {component}: Review passed with no findings
```

### Step 6: Update Lifecycle State

Update `lifecycle.json` to mark the review as complete.

**⚠️ CRITICAL: Read the EXISTING lifecycle.json first, then update these specific fields while preserving ALL other fields. Write the COMPLETE file back.**

Fields to update:
1. Set `updated_at` to current ISO timestamp
2. Set `stages["planning.requirements"].review.status` to `"complete"`
3. Set `stages["planning.requirements"].review.completed_at` to current ISO timestamp
4. Set `stages["planning.requirements"].review.artifacts_count` to the number of review artifacts
5. Append a new history entry

Example of the `stages["planning.requirements"]` section after update:
```json
{
  "planning.requirements": {
    "status": "drafted",
    "started_at": "{same}",
    "drafted_at": "{same}",
    "review": {
      "status": "complete",
      "started_at": "{same}",
      "completed_at": "{NEW ISO-timestamp}",
      "artifacts_count": 5
    }
  }
}
```

New history entry to append:
```json
{
  "timestamp": "{ISO-timestamp}",
  "stage": "planning.requirements",
  "action": "review_applied",
  "actor": "chat"
}
```

### Step 7: Instruct User on Next Steps

**If all reviews passed OR user addressed findings:**

```
✅ Requirements review complete!

📋 Review Summary:
- {X} components reviewed
- {Y} findings addressed
- {Z} reviews passed without changes

📁 Artifacts:
- Review summary: reviews/planning.requirements/review-summary.md
- Changes log: changes/planning.requirements.changes.md

🚀 Next Steps:
1. Review the changes made to feature.md
2. Make any additional manual adjustments
3. Run `/plan-arch` to begin architecture planning

Session: {session-path}
```

**If there are critical findings the user chose not to address:**

```
⚠️ Requirements review complete with unaddressed critical findings

The following critical findings were not addressed:
- {F-XXX}: {description}

You may proceed to /plan-arch, but be aware that:
- Architecture decisions may be based on incomplete requirements
- These issues may resurface during architecture review

Run `/plan-arch` when ready to continue.
```

## What This Command Does NOT Do

- ❌ In **sidecar mode only**: run reviews in this chat before artifacts are ready / skip polling (MUST wait for sidecar, or fall back to inline)
- ❌ Generate architecture/design documents
- ❌ Proceed to next stage automatically
- ❌ Block progress on critical findings (human decides)
- ❌ Invent findings if reviews pass

## Pass-Through Behavior

**If all reviews pass with no findings:**

1. Review artifacts will have `status: "passed"` and `findings: []`
2. `apply-reviews.tasks.md` will have "no action needed" entries
3. No changes will be made to `feature.md`
4. Proceed directly to "Next Steps" message

**Do NOT invent findings just to have something to report.**

## Quick Reference: Polling Code Pattern (sidecar mode only)

```bash
# Use shell to sleep between polls
sleep 5
```

Then read lifecycle.json and check status. Repeat until:
- `review.status === 'artifacts_ready'` (success)
- 60 attempts reached (timeout → offer fallback)
