---
description: Generate requirements document (feature.md) for a new feature
---
# /plan-req - Requirements Planning Command

Generate a structured `feature.md` document from a user prompt as part of the strategy-first
planning workflow.

## Workflow Position

```
[/plan-req] ←── YOU ARE HERE
     ↓
/plan-req-review
     ↓
/plan-arch
     ↓
...
```

**Note (AC-10.3):** the optional `use_case_ids` journey field (Step 5/Step 6) is an additive
field on the existing Actors/User Journeys sections — no new top-level SDLC stage is introduced.

## Prerequisites

- User has provided a feature description or prompt
- Must be on a valid development branch (feature/*, bugfix/*, hotfix/*, etc.)

## Model preference (attempt to influence)

Read `components/ai-runner-thonnas/src/modules/tm-session-lifecycle/thonnas-config.json`. If
`config.default.lifecycle_stage_providers.planning.requirements` exists, suggest to the user at
the start: "For consistency with your lifecycle preferences, consider using model {model} for
this stage." (Tools like Cursor in auto mode may or may not honor this — this is an attempt to
influence model selection.)

## Plan Mode (recommended)

If your IDE supports Plan Mode (e.g., Cursor: Shift+Tab in agent input), consider using it before
generating. Plan Mode helps:
- Research the codebase and docs
- Ask clarifying questions interactively
- Produce an editable plan before execution

## Execution Steps

### Step 0: Ask Clarifying Questions (minimum 5)

**Before generating feature.md, ask at least 5 clarifying questions.** Example questions:

1. Who (or what) are the actors here — end users, support staff, external systems, scheduled
   jobs/webhooks? Don't assume every trigger is a human clicking something.
2. What problem does this solve that isn't solved today?
3. What does success look like? How will we measure it?
4. Are there constraints (timeline, budget, technical)?
5. What is explicitly out of scope?
6. If you had to ship only ONE user story from this feature, which delivers the most value —
   use that to anchor priority ordering for everything else.

### Step 1: Initialize Session

Run the session initialization script to validate git branch and set up the session.

---

**Option A - Bash Script (RECOMMENDED):**

```bash
# From monorepo root - works on macOS, Linux, Git Bash, WSL
bash components/pm-thonnas/scripts/init-session.sh --command plan-req
```

**⚠️ Troubleshooting:**
- **Permission denied** → Run: `chmod +x components/pm-thonnas/scripts/init-session.sh`
- **Git Bash crash (DLL addresses in output)** → Use Option B (Manual) instead
- **"not a git repository"** → Ensure you're in the monorepo root

---

**Option B - Manual Fallback (ALWAYS WORKS):**

If the bash script fails, perform manual initialization. **This is equally valid:**

1. **Verify git branch:**
   - Read: `git branch --show-current`
   - Must match: `feature/*`, `feat/*`, `bugfix/*`, `hotfix/*`, or `fix/*`
   - Extract feature ID (e.g., `feature/FEAT-011-auth` → `FEAT-011`)
   - If on `main` or `dev` → **STOP** and prompt the user to create/switch to the next available `feature/FEAT-{nnn}`:
     1. Scan `project/features/` for `FEAT-{digits}`; next id = highest + 1 (or `FEAT-001` if none)
     2. Show: `git checkout -b feature/FEAT-{nnn}`
     3. Ask user to confirm, create/switch, then re-run `/plan-req`
   - If no FEAT-XXX in branch → prompt user for feature ID

2. **Check for feature conflict:**
   - Check if `project/features/{FEAT-ID}/feature.md` exists
   - If exists and unrelated to user's request → follow **Step 1b: Handle Feature Conflict**
   - If doesn't exist or is related → proceed

3. **⚠️ CRITICAL: Check for existing sessions FIRST:**
   - List: `project/features/{FEAT-ID}/sessions/`
   - If sessions exist → **Prompt user** with the existing sessions:

   ```
   📂 Existing sessions found for {FEAT-ID}:

   1. {session-id-1} (created: {date}, status: {stage.current})
   2. {session-id-2} (created: {date}, status: {stage.current})

   Choose an option:
   - **[R] Resume** the latest session ({latest-session-id})
   - **[1-N]** Resume a specific session by number
   - **[N] New** - Create a new session (starts fresh)

   Which would you like?
   ```

   - If user chooses to resume → use that session, set `isNewSession: false`
   - If user chooses new → proceed to create new session folder

4. **Create session folder (only if new):**
   - Path: `project/features/{FEAT-ID}/sessions/{timestamp}_{slug}/`
   - Timestamp: `YYYY-MM-DDTHH-MM-SS` (use actual current time!)
   - Slug: kebab-case feature ID (e.g., `feat-011`)

5. **Continue to Step 2**

---

**Resuming a session:**
```bash
bash components/pm-thonnas/scripts/init-session.sh --command plan-req --session-id {session-id}
```

**Handle the JSON output:**

**On success** (exit code 0):
```json
{
  "success": true,
  "featureId": "FEAT-013a",
  "branchName": "feature/FEAT-013a",
  "branchType": "feature",
  "sessionId": "2026-02-04T10-30-00_feat-013a",
  "sessionPath": "project/features/FEAT-013a/sessions/2026-02-04T10-30-00_feat-013a",
  "lifecyclePath": "...",
  "isNewSession": true
}
```
→ Continue to Step 2 using these values.

**On error** (exit code 1):
```json
{
  "success": false,
  "error": "Cannot work on protected branch 'main'",
  "errorType": "PROTECTED_BRANCH",
  "guidance": "..."
}
```
→ Display the error and guidance to the user. **STOP** - do not proceed.

**Error types and actions:**
| errorType | Action |
|-----------|--------|
| `PROTECTED_BRANCH` | Prompt user to create/switch to next available `feature/FEAT-{nnn}` (scan `project/features/`, highest+1 or FEAT-001), then re-run `/plan-req` |
| `INVALID_BRANCH` | Tell user to rename branch to follow conventions |
| `INCOMPATIBLE_STATE` | Tell user session is in wrong state, suggest starting new |
| `GIT_ERROR` | Tell user to check git installation/repository |
| `FEATURE_CONFLICT` | Prompt user with choices (see Step 1b below) |

### Step 1b: Handle Feature Conflict (if detected)

When the feature ID extracted from the branch (e.g., `FEAT-011`) already has existing content that appears unrelated to the user's request, **do NOT reject automatically**. Instead, prompt the user with choices:

**Detection:**
- Check if `project/features/{FEAT-ID}/feature.md` exists
- If it exists, read its title/overview
- Compare with user's current request
- If they appear to be different features → conflict detected

**Prompt the user:**

```
⚠️ Feature ID Conflict Detected

You're on branch `feature/feat-011`, which maps to `FEAT-011`.

However, FEAT-011 already exists with content:
  "{existing feature title}"

Your current request appears to be a different feature:
  "{user's request summary}"

**Choose how to proceed:**

1️⃣ **Create new feature** (recommended for unrelated work)
   → I'll assign the next available ID (FEAT-XXX)
   → You can optionally create a new branch, or stay on this branch

2️⃣ **Extend existing feature** (if this IS related to FEAT-011)
   → I'll add to the existing feature.md
   → Useful for adding scope to an existing feature

3️⃣ **Override with new feature** (replace FEAT-011 content)
   → ⚠️ This will archive the existing content
   → Use only if the old content is obsolete

4️⃣ **Cancel** - I need to think about this

Please reply with 1, 2, 3, or 4.
```

**Handle user's choice:**

| Choice | Action |
|--------|--------|
| **1** | Find next available FEAT-ID, create session there. Inform user: "Creating FEAT-XXX. Note: You can stay on this branch - Thonnas supports multi-feature branches." |
| **2** | Use existing feature folder, create new session within it, load existing feature.md for context |
| **3** | Archive existing `feature.md` to `feature.md.archived-{timestamp}`, proceed with new content |
| **4** | Stop execution, let user decide |

**Note on multi-feature branches:** It's valid for a branch like `feature/q1-release` or `feature/feat-011` to contain work for multiple features. The branch-to-feature mapping is a suggestion, not a hard constraint.

### Step 2: Load Draft Guidance

Read the aggregated draft guidance:
```
.agents/memories/sdlc-thonnas--planning.requirements.draft.aggregate.md
```

This contains component-specific requirements guidance that should inform your output.

**Strategy rules hook:** apply every aggregated rule file named `strategy--*` whose `Strategy rule:` banner line (first body line; its `stages:` list mirrors the source frontmatter) lists this stage (`plan-req`) or `all`. These files exist only in projects where the strategy is active, so their absence means nothing applies.

### Step 3: Create Session Files (if new session)

If `isNewSession` is `true`, create the initial files:

**prompt.md** - Save the user's original prompt:
```markdown
# Original Prompt

{user's feature request}
```

**lifecycle.json** - Create with initial state.

**⚠️ CRITICAL: You MUST use this EXACT JSON structure. The ai-runner sidecar validates this schema strictly. ANY deviation (missing fields, renamed keys, different nesting) will cause the sidecar to fail. Copy this template and fill in the placeholders.**

```json
{
  "schema_version": "1.0",
  "session_id": "{sessionId}",
  "feature_id": "{featureId}",
  "created_at": "{ISO-timestamp}",
  "updated_at": "{ISO-timestamp}",
  "metadata": {
    "title": "{extracted-title-from-prompt}",
    "original_prompt": "{user-prompt-text}",
    "components_affected": [],
    "modules_affected": [],
    "marketplace_installs_pending": [],
    "marketplace_installs_completed": []
  },
  "stage": {
    "current": "planning.requirements"
  },
  "stages": {
    "planning.requirements": {
      "status": "in_progress",
      "started_at": "{ISO-timestamp}",
      "review": { "status": "not_started" }
    },
    "planning.architecture": {
      "status": "not_started",
      "review": {
        "status": "not_started",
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
  },
  "deviations": [],
  "history": [
    {
      "timestamp": "{ISO-timestamp}",
      "stage": "planning.requirements",
      "action": "session_created",
      "actor": "chat"
    }
  ]
}
```

**Schema rules:**
- `schema_version` MUST be the string `"1.0"` (not a number)
- `stages` keys MUST use dot-notation: `"planning.requirements"`, `"planning.architecture"`, `"planning.install_deps"`, `"planning.tasks"`, `"coding"` — NOT nested objects like `"planning": { "requirements": ... }`
- Every stage MUST have a `review` object with at least `{ "status": "not_started" }`
- `planning.architecture.review` SHOULD include `passes_completed` (number, default `0`) for dual arch-review passes
- `planning.install_deps` tracks marketplace module/component installs between the 1st and 2nd `/plan-arch-review` (`not_started` | `in_progress` | `complete` | `skipped`)
- `coding` stage MUST include `"phases": {}`
- `deviations` and `history` MUST be arrays (even if empty)
- `metadata` MUST include `title`, `original_prompt`, `components_affected`, `modules_affected`
- `metadata.marketplace_installs_pending` / `marketplace_installs_completed` SHOULD be string arrays of package names (e.g. `@thonnas/tm-user-count`)

### Step 4: Identify Actors

Before writing any story, identify every **actor** — not just human end users. An actor is
**a person, event, or time-trigger that initiates a journey.** Examples: a signed-up user, a
support rep, an incoming webhook from a payment provider, a nightly cron job, another internal
service calling an API. Missing a non-human actor here is the most common way a feature's
async/background behavior gets left out of requirements entirely.

Assign each a stable ID (`A-1`, `A-2`, ...). Every subsequent User Story must reference one.

### Step 5: Identify User Journeys and write User Stories

**Additive note (no new stage introduced):** each journey you write also gets one optional
`**Possible use_case_ids:**` line (see the `J-{n}` template in Step 6) so `/plan-arch` can later
turn it into a `marketplace_search` journey spec without you producing any new document or
section — this reuses the Actors/User Journeys content you're already writing below. Leave it
as `none identified yet` when you don't know whether a matching `thonnas-journeys.json` entry
exists; `/plan-req-review` checks any non-empty value for a possible duplicate.

A **journey** is an ordered sequence of user stories a given actor goes through to reach one
larger outcome (e.g. "new user onboarding": sign up → verify email → complete profile). Identify
journeys first, at a high level (name + actor + goal), then decompose each into the user stories
that make it up, assigning story IDs as you go — a story can appear in more than one journey if
it's genuinely reused.

**Write every story to the INVEST pattern** (this governs HOW you write each story, not an
extra section to render in the document):
- **I**ndependent — a story shouldn't require another story to be in-progress simultaneously;
  if two stories are tightly coupled, consider whether they're really one story
- **N**egotiable — describe the outcome, not the implementation; leave room for `/plan-arch` to
  choose how
- **V**aluable — every story must deliver value on its own to the actor who initiates it; if you
  can't articulate the value, it's not a story, it's a task — push it to `/plan-tasks` instead
- **E**stimable — enough is known to roughly size it; if it's too vague, ask a clarifying
  question instead of writing a mushy story
- **S**mall — if a story feels like it needs more than a handful of Acceptance Criteria to pin
  down, split it into two stories and note the split (e.g. "split from original ask: registration
  separated from email verification because they have independent value and failure modes")
- **T**estable — satisfied by the Acceptance Criteria you write under it; if you can't write a
  concrete AC, the story isn't ready

**Prioritize both journeys and stories by value delivered, most valuable first** — independent
of implementation effort (effort/estimation is explicitly out of scope for `/plan-req`; that
reasoning belongs to `/plan-tasks`). Use a simple tier:
- `P1` — must-have; the feature doesn't make sense without it
- `P2` — should-have; clearly valuable, feature is still coherent without it for a first cut
- `P3` — nice-to-have; cut candidate under time pressure

Within a tier, list order is the finer-grained rank (most value first).

### Step 6: Generate feature.md

Create `feature.md` in the session folder with this structure:

```markdown
# {FEAT-ID}: {Title}

## Overview

{1-2 sentence summary of the feature}

## Problem Statement

{What problem does this solve? Why is it needed?}

## Hypothesis (if applicable)

{What are we trying to validate?}

## Goals

### Primary Goals
- {Goal 1}
- {Goal 2}

### Secondary Goals
- {Goal 1}

### Non-Goals (Out of Scope)
- {Explicit non-goal 1}
- {Explicit non-goal 2}

---

## Actors

### A-1: {Actor Name}
**Type:** person | event | time-trigger
**Description:** {who/what this is, and what initiates a journey for them}

### A-2: {Next Actor}

{Continue pattern for all actors — include non-human actors (webhooks, cron jobs, other services)}

---

## User Journeys

(Ordered by priority, most value first. Journeys reference the User Stories below by ID.)

### J-1: {Journey Name}
**Priority:** P1
**Actor:** A-1 ({actor name})
**Goal:** {the larger outcome this journey accomplishes for the actor}
**Possible use_case_ids:** [{id-1}, {id-2}] (or "none identified yet")

**Steps (in order):**
1. US-1: {short restatement}
2. US-3: {short restatement}
3. US-2: {short restatement}

---

### J-2: {Next Journey}

{Continue pattern for all journeys}

---

## User Stories

(Ordered by priority, most value first.)

### US-1: {User Story Title}
**Priority:** P1
**Actor:** A-1 ({actor name})

**As a** {role},
**I want** {feature/capability},
**So that** {benefit}.

**Acceptance Criteria:**
- [ ] AC-1.1: {Specific, testable criterion}
- [ ] AC-1.2: {Another criterion}

---

### US-2: {Next User Story}

{Continue pattern for all user stories. If a story was split from a larger ask per the INVEST
"Small" guidance, note it: "_Split from original ask: {reason}_"}

---

## Success Criteria

1. {How we know the feature is complete}
2. {Measurable outcome}

## Business Metrics

1. {List real world business metrics related to these features. e.g. user.signup.start and user.signup.success metrics}
2. {List Expected Measurable outcomes}


## Dependencies

- {Dependency 1}
- {Dependency 2}

## Target Audience

- **Primary**: {Who benefits most}
- **Secondary**: {Other beneficiaries}
```

**IMPORTANT:**
- Identify actors (Step 4) before writing journeys or stories — every story references one
- Follow the user story format exactly: "As a [role], I want [feature], so that [benefit]"
- Apply the INVEST pattern when writing stories (Step 5) — split stories that aren't Small,
  reject stories that aren't Valuable on their own
- Use checkbox format for acceptance criteria: `- [ ] AC-X.Y:`
- Order both User Journeys and User Stories by priority (P1 → P2 → P3), most value first within
  each tier — priority reflects value delivered only, never implementation effort
- A journey's step list must reference real US-N IDs that exist below it in the document
- Do NOT include implementation details (that's for /plan-arch)
- Do NOT include task breakdowns (that's for /plan-tasks)
- Do NOT write any code (that's for /code-it)

### Step 7: Update Lifecycle State

Update `lifecycle.json` to mark requirements as drafted (ready for auto-review).

**⚠️ CRITICAL: Read the EXISTING lifecycle.json first, then update these specific fields while preserving ALL other fields. Write the COMPLETE file back — do NOT write a partial JSON.**

Fields to update:
1. Set `updated_at` to current ISO timestamp
2. Set `stages["planning.requirements"].status` to `"drafted"`
3. Set `stages["planning.requirements"].drafted_at` to current ISO timestamp
4. Append a new entry to the `history` array

After update, the file should look like this (with all original fields preserved):

```json
{
  "schema_version": "1.0",
  "session_id": "{same sessionId}",
  "feature_id": "{same featureId}",
  "created_at": "{same original timestamp}",
  "updated_at": "{NEW ISO-timestamp}",
  "metadata": {
    "title": "{same title}",
    "original_prompt": "{same prompt}",
    "components_affected": [],
    "modules_affected": []
  },
  "stage": {
    "current": "planning.requirements"
  },
  "stages": {
    "planning.requirements": {
      "status": "drafted",
      "started_at": "{same started_at}",
      "drafted_at": "{NEW ISO-timestamp}",
      "review": { "status": "not_started" }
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
  },
  "deviations": [],
  "history": [
    {
      "timestamp": "{original timestamp}",
      "stage": "planning.requirements",
      "action": "session_created",
      "actor": "chat"
    },
    {
      "timestamp": "{NEW ISO-timestamp}",
      "stage": "planning.requirements",
      "action": "feature_md_generated",
      "actor": "chat"
    }
  ]
}
```

**Note:** The "drafted" status indicates the document has been created and is ready for
automated review via `/plan-req-review`. The status changes to "complete" only after
the review cycle (auto-review + human review) is finished.

### Step 8: Instruct User

After generating `feature.md`, display:

```
✅ Requirements document generated: feature.md

📋 Session Info:
- Feature: {featureId}
- Session: {sessionId}
- Path: {sessionPath}

📋 Summary:
- Actors: {count}
- User Journeys: {count} ({P1-count} P1, {P2-count} P2, {P3-count} P3)
- User Stories: {count} ({P1-count} P1, {P2-count} P2, {P3-count} P3)

📋 Next Steps:
1. Review the generated feature.md
2. Make any manual adjustments needed
3. Run `/plan-req-review` to validate against component rules

💡 Tip: The session ID is {sessionId} - use this if you need to resume in a new chat.
```

## What This Command Does NOT Do

- ❌ Generate architecture/design documents
- ❌ Generate task breakdowns
- ❌ Write any implementation code
- ❌ Run review prompts (that's /plan-req-review)
- ❌ Proceed to next stage automatically
- ❌ Estimate implementation effort when assigning priority — priority reflects value delivered
  only; effort/estimation belongs to `/plan-tasks`

## Session Context

**Remember the session ID** (`{sessionId}`) for subsequent commands in this chat session.
When running `/plan-req-review` or other commands, the session context will be maintained.

