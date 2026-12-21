---
description: Capture phase learnings and update design for next phase
---
# /apply-learnings {n} - Learnings Command (Per-Phase, CONSUMER)

Capture what was learned during Phase {n} implementation and code review, update `feature.design.md` for the next phase, and emit a **Prompt Improvement Brief** for marketplace/package authors.

**Mode:** consumer — submits briefs via MCP (or local queue). Does **not** edit installed package prompts. Package authors use `/author-apply-learnings {n}`.

## Workflow Position

```
/plan-tasks {n} → /plan-tasks-review {n}
     ↓
/code-it {n} → /code-review {n} → /verify {n}
     ↓
[/apply-learnings {n}] ←── YOU ARE HERE
     ↓
/plan-tasks {n+1} → ... (repeat next phase)
```

**This is the last step before starting the next phase.** Learnings from phase N are applied directly into the `feature.design.md` Phase N+1 section so that `/plan-tasks {n+1}` reads an already-updated design.

**Preferred model for this command:** Modal GLM-5 (`zai-org/GLM-5-FP8`). Use the Modal API (e.g. `modal-api` container at http://localhost:8084 or Cursor model set to Modal/GLM-5) when executing this command so that only apply-learnings uses this model; other commands use cursor-cli first.

## Prerequisites

- `implementation.phases[{n}].verification.status === 'passed'` (preferred)
- `phases/phase-{n}/tasks.md` exists with completion tracking
- `phases/phase-{n}/changes/` contains change artifacts
- `phases/phase-{n}/reviews/coding/` contains review artifacts (if code review was run)
- `phases/phase-{n}/verification-results.md` exists (if verification was run)

## Phase Number Handling

The command accepts an optional phase number `{n}`:
- **If provided**: Use that phase number directly
- **If omitted**: Infer from lifecycle: use `implementation.current_phase`
- **If ambiguous**: Ask the user

## Soft Enforcement Check

**Before proceeding, check the lifecycle state:**

1. Read `lifecycle.json` from the current session
2. Verify `implementation.phases[{n}].verification.status === 'passed'`

**If verification status is NOT `passed`:**

```
⚠️ WARNING: Verification Not Complete

Phase {n} code has not been verified.
Current verification status: {actual-status}

Impact of proceeding:
- Learnings may miss test failures and build issues
- Verification fix cycles won't be captured in learnings
- Code may not compile or pass tests

Consider running `/verify {n}` first.
Do you want to continue anyway? (The deviation will be logged)
```

Soft warning only — not a hard block. Log deviation if user proceeds.

**If verification failed (status === 'failed'):**

```
⚠️ WARNING: Verification Failed

Phase {n} verification completed with failures.
Some checks did not pass after fix/retest cycles.

Impact: Learnings will capture the failures, which is still valuable.
Proceeding is recommended to document what went wrong.

Do you want to continue? (The deviation will be logged)
```

**If verification was blocked (status === 'blocked'):**

```
⚠️ WARNING: Verification Incomplete — Blocked Checks

Phase {n} verification has BLOCKED checks — some tests could not run
due to infrastructure or dependency issues.

Blocked checks mean code was NEVER tested for those scenarios.
Hidden integration bugs (e.g., wrong API URL, auth config, runtime
wiring) may exist and will only surface when blockers are resolved.

STRONGLY RECOMMENDED: Resolve blockers and re-run `/verify {n}` first.

Impact of proceeding without full verification:
- Learnings will be based on incomplete verification data
- Integration bugs may propagate to the next phase
- The next phase may inherit undetected issues

Do you want to continue anyway? (The deviation will be logged)
```

## Execution Steps

### Step 1: Resume Session

Locate the existing session.

1. **Find session folder**: Look for `sessions/*/lifecycle.json` under the feature folder
2. **Verify session state**: Read `lifecycle.json`, confirm phase {n} exists and is at coding review_complete (or acknowledged deviation)

### Step 2: Load Phase Context

Read ALL of the following:

1. **Task file**: Read `phases/phase-{n}/tasks.md`
   - Count `- [x]` (completed) vs `- [ ]` (not completed)
   - Calculate completion rate: `completed / total`
   - Note any tasks that were split, merged, or skipped

2. **Change artifacts**: Read all `phases/phase-{n}/changes/*.change.md`
   - Understand what files were created/modified/deleted
   - Cross-reference with task specifications
   - Note the strategies applied

3. **Code review artifacts**: Read `phases/phase-{n}/reviews/coding/` (if exists)
   - Extract review findings and their severity
   - Note which findings were applied vs deferred
   - Identify recurring patterns

4. **Verification results**: Read `phases/phase-{n}/verification-results.md` (if exists)
   - Extract test pass/fail counts
   - Note fix/retest cycle data (what was broken, what was fixed)
   - Note sidecar review results from fix cycles
   - Incorporate test outcomes into learnings

5. **Feature design**: Read `feature.design.md` from session folder
   - Identify remaining phases
   - Understand the Phase N+1 scope (for update proposals)
   - Read the Selection Decision Table for strategy context

6. **Learnings draft guidance**: Read learnings prompts from installed packages/libs
   - `sdlc/learnings.draft.md` (sdlc-thonnas + impacted packages)
   - `sdlc/learnings.prompt-improvements.md` (brief quality bar)
   - Strategy/schema: `spec/strategies/docs/sdlc.learnings.prompt-improvements.md` and `spec/schemas/thonnas-prompt-improvement-brief.v1.schema.json` under sdlc-thonnas
   - **Do not** require `components/pm-thonnas/...` — that path is obsolete

### Step 3: Generate Phase Learnings

Create `phases/phase-{n}/learnings.md` in the session folder:

```markdown
# Phase {N} Learnings

**Feature:** {FEAT-ID}
**Session:** {session-path}
**Phase completed:** {ISO-timestamp}

## Summary

- Tasks completed: {X}/{Y} ({Z}%)
- Estimated effort: {Xh}
- Actual effort: {Yh} (estimated based on task completion)
- Code review findings: {count} ({applied}/{deferred})
- Components affected: {list}

## Effort Analysis

| Task | Estimated | Actual | Delta | Notes |
|------|-----------|--------|-------|-------|
| T-{n}.1 | 2h | ~3h | +1h | {reason for difference} |
| T-{n}.2 | 1h | ~0.5h | -0.5h | {reason} |
| ... | ... | ... | ... | ... |
| **Total** | **Xh** | **~Yh** | **±Zh** | |

## Learnings

### L-{next}: {Learning Title}

**Discovery:** {what happened or was observed during implementation}

**What we learned:**
- {bullet points of key insights}

**Validation:** {how we confirmed this learning — e.g., code review finding, test result, manual observation}

**Impact on next phase:** {specific, actionable recommendations for Phase N+1}

---

{repeat for each learning — continue L-number sequence from previous phases}

## Design Update Proposals for Phase {N+1}

{see Step 4 for proposals}

## Recommendations for Phase {N+1}

1. {Specific, actionable recommendation}
2. {Another recommendation}
3. {Another recommendation}
```

**Learnings should cover:**
- **Planned vs Actual**: What was completed vs what was planned
- **Effort accuracy**: Were estimates realistic?
- **Technical discoveries**: Unexpected dependencies, better patterns
- **Module naming (L19)**: Any corrections applied
- **Strategy accuracy**: Did the design's strategy selections work?
- **Anti-patterns**: Patterns to avoid in future phases
- **Adjustments for next phase**: Concrete recommendations

### Step 4: Apply Learnings to feature.design.md

**CRITICAL:** This is the step that closes the iterative loop. Without this, learnings exist in a separate file but don't influence the next phase.

**Flow:** `learnings.md` generated → `feature.design.md` Phase N+1 updated → `/plan-tasks {n+1}` reads updated design → tasks reflect learnings

#### 4a: Read Next Phase Section

1. Read `feature.design.md` from the session folder
2. Identify the Phase N+1 section
3. If this is the **final phase** (no Phase N+1), skip design updates

#### 4b: Generate Update Proposals

For each learning that impacts the next phase, generate a specific proposal:

```markdown
### Proposal {N}: {Title}

**Target:** Phase {N+1}, Section: {deliverables|entry-actions|exit-criteria|other}
**Current text:** "{existing text from feature.design.md}"
**Proposed change:** "{updated text}"
**Rationale:** Based on L-{M}: {learning summary}
```

**Examples:**
- "Add new deliverable: 'Validate X pattern discovered in Phase {n} coding'"
- "Update entry action: 'Read Phase {n} learnings — discovered that strategy Y needs Z adjustment'"
- "Add to exit criteria: 'Verify module naming follows L{M} corrections'"

Proposals may also update shared sections (Schema Changes, Decision tables) if learnings affect the overall design.

#### 4c: Display Proposals for Confirmation

Show all proposals to the user:

```
📝 Design Update Proposals for Phase {N+1}

Based on Phase {n} learnings, I propose the following updates to feature.design.md:

### Proposal 1: {Title}
Target: Phase {N+1}, {section}
Change: {description}
Rationale: L-{M} — {summary}

### Proposal 2: {Title}
Target: Phase {N+1}, {section}
Change: {description}
Rationale: L-{M} — {summary}

Would you like to:
- [A] Accept all proposals
- [R] Review each individually (accept/reject/modify per proposal)
- [S] Skip design updates
```

#### 4d: Apply Accepted Updates

For each accepted proposal:
1. Update the specific section of `feature.design.md`
2. Mark each applied update with: `(Updated from Phase {n} learnings — see phases/phase-{n}/learnings.md)`

#### 4e: Verify Coherence

After applying updates:
- Confirm the updated Phase N+1 section doesn't conflict with existing content
- Confirm it reads as a complete, self-contained phase description
- `/plan-tasks {n+1}` will read this section — it must be clear and actionable

### Step 5: Append to Cumulative Learnings

Append key insights to `sessions/phase-learnings.md`:
- Follow the established format (L-number sequence)
- Each learning has: Discovery, What we learned, Validation, Impact sections
- Continue the L-number sequence from previous phases

### Step 5b: Prompt Improvement Brief (CONSUMER — REQUIRED)

**Strategy:** `sdlc.learnings.prompt-improvements`  
**Schema:** `thonnas-prompt-improvement-brief.v1.schema.json`  
**Guidance:** `sdlc/learnings.prompt-improvements.md`

This command is **consumer mode**. It must **not** edit package source under `.thonnas/libs/**`, `node_modules/**`, or other installed package trees.

1. Identify impacted packages from change artifacts / strategies / components touched in the phase.
2. Mine user corrections + AI troubleshooting + CRITICAL review/verify lessons.
3. Write:
   - `phases/phase-{n}/prompt-improvements.json` (schema-valid brief, `"mode": "consumer"`)
   - `phases/phase-{n}/prompt-improvements.md` (short human summary)
4. If there are **zero** durable package-level improvements, still write the JSON with `"improvements": []` **only if** you also set a single explanatory improvement is inappropriate — prefer omitting the file and noting “no prompt improvements” in learnings. Prefer creating the brief whenever there was user correction or non-trivial troubleshooting.
5. **Submit** the brief:
   - If marketplace MCP tool `marketplace_submit_prompt_improvement_brief` (or successor documented by marketplace) is available: call it with the brief JSON; record `submission.status=submitted` + `remoteId`.
   - If MCP is unavailable: copy the brief to `sessions/prompt-improvement-queue/{featureId}-phase-{n}-{timestamp}.json`, set `submission.status=queued_local`, and tell the user the queue path.
6. **Refuse** any edit to installed package prompts/rules. If the user needs upstream prompt changes in a writable package worktree, tell them to run `/author-apply-learnings {n}` there.

### Step 6: Update Lifecycle State

**⚠️ CRITICAL: Read the EXISTING lifecycle.json first, then update.**

Fields to update:
1. Set `updated_at` to current ISO timestamp
2. Set `implementation.phases[{n}].learnings.status` to `"complete"`
3. Set `implementation.phases[{n}].learnings.completed_at` to current ISO timestamp
4. Set `implementation.phases[{n}].learnings.design_updates_applied` to `true` or `false`
   - `true` if user accepted at least one design doc update
   - `false` if all proposals were rejected or no proposals made
5. Set `implementation.phases[{n}].learnings.learnings_file_path` to the generated file path
6. Set `implementation.phases[{n}].learnings.prompt_improvements_path` when a brief was written
7. Set `implementation.phases[{n}].learnings.prompt_improvements_submission` to `submitted` | `queued_local` | `skipped` | `failed`
8. Append history entry:

```json
{
  "timestamp": "{ISO-timestamp}",
  "stage": "implementation",
  "phase": {n},
  "step": "learnings",
  "action": "learnings_complete",
  "actor": "chat",
  "design_updated": true,
  "prompt_improvements_submission": "queued_local"
}
```

**If this is the final phase** (n === total_phases):
- Set `implementation.status` to `"complete"`
- Suggest `/doc-sync` or final completion workflow

### Step 7: Instruct User on Next Steps

**If NOT the final phase:**

```
✅ Phase {n} learnings captured! (consumer mode)

📋 Learnings Summary:
- Learnings documented: {count}
- Design updates applied: {count}/{total proposals}
- Prompt improvement brief: {path} ({submission status})
- Phase completion: {X}/{Y} tasks ({Z}%)

📁 Artifacts:
- Phase learnings: phases/phase-{n}/learnings.md
- Prompt improvements: phases/phase-{n}/prompt-improvements.json
- Cumulative learnings: sessions/phase-learnings.md
- Design doc: feature.design.md (Phase {N+1} updated with learnings)

🚀 Next Steps:
1. Review the updated design doc (Phase {N+1} section)
2. Run `/plan-tasks {n+1}` to plan the next phase
3. Package authors: process briefs via marketplace inbox or `/author-apply-learnings` in package source

💡 Note: This consumer command does not edit installed package prompts.
   Use `/author-apply-learnings {n}` in a writable package worktree to apply upstream prompt changes.

Session: {session-path}
```

**If final phase:** keep the existing final-phase summary and also list the prompt-improvements submission status.

## What This Command Does NOT Do

- ❌ Run code reviews (that's `/code-review`)
- ❌ Implement code (that's `/code-it`)
- ❌ Generate tasks (that's `/plan-tasks`)
- ❌ Apply design updates without user confirmation
- ❌ Proceed to next phase automatically
- ❌ Modify completed phases in the design doc
- ❌ Skip learnings generation (even if all tasks were completed perfectly)
- ❌ Use the sidecar (this is a chat-only command — no polling needed)
- ❌ Edit installed package `sdlc` or `.rulesync` (author mode only — `/author-apply-learnings`)
- ❌ Implement the marketplace MCP receiver (marketplace owns that service)
