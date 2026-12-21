---
description: Start a new task with strategy-first planning and marketplace integration
---
# /plan Command

Start a new implementation task with strategy-first architecture planning.

## Step 1: Create Task Lifecycle

Create a task lifecycle document at `components/pm-thonnas/workspace/in-progress/{task-id}.json`:

```json
{
  "schema_version": "1.0",
  "task_id": "{YYYYMMDD}_{HHMMSS}_{slug}",
  "created_at": "{ISO timestamp}",
  "updated_at": "{ISO timestamp}",
  "metadata": {
    "title": "{task title}",
    "description": "{task description}",
    "feature_id": null,
    "feature_docs": null,
    "components_affected": [],
    "modules_affected": [],
    "original_prompt": "{user's original request}"
  },
  "state": "planning",
  "history": [{
    "transition": "task_created",
    "from_state": null,
    "to_state": "planning",
    "at": "{ISO timestamp}",
    "triggered_by": "agent"
  }]
}
```

**Note:** For FEAT-xxx tasks, set `feature_id` and `feature_docs` to reference the feature documentation. The feature files become the source of truth for the plan.

---

## Step 1.5: Feature Documentation Structure

**MANDATORY: Understand where content belongs before writing anything.**

| File | Content | Focus |
|------|---------|-------|
| `feature.md` | User stories + acceptance criteria | **WHAT** (business requirements) |
| `feature.design.md` | Technical architecture | **HOW** (technical approach) |
| `feature.phase-{n}.tasks.md` | Step by Step technical implementation details | **STEPS** (technical approach) |

### feature.md MUST contain:
- Customers
- Problem statement
- Goals (bulleted list)
- **User stories** in format: "As a [role], I want [feature], so that [benefit]"
- **Acceptance criteria** for each user story (checkboxes: `- [ ] AC-X.Y: ...`)
- Success criteria
- Dependencies

### feature.design.md MUST contain:
- **MANDATORY** Strategy selection reasoning and justification for custom code over existing or marketplace when proposed
- Architecture diagrams (ASCII)
- Component details and code examples
- API schemas and data models
- Backward or forward compatibility considerations
- Data migration plan (if any) for new data structures or evolution plan for existing data structures
- Implementation phase design and reasoning. Phases should be scoped to be small to medium in effort.
- Technical trade-offs and decisions
- Considerations left intentionally Out of scope 
- Security considerations
- Scaling considerations
- Testing and validation strategy with focus on End to End automated testing that aligns with user stories and acceptance criteria
- Local development considerations (data seeding, able to fully run locally, etc)
- Technical Monitoring and alerting considerations
- Business metric Monitoring and alerting considerations
- Infra cost estimates for small, medium, and high usage considerations
- Opportunities for abstraction in the future
- Open Questions

### feature.phase-{n}.tasks.md file(s) MUST contain:
- One phase per file
- step by step tasks with checkboxes to achieve all features and acceptance criteria
- instructions to checkoff tasks as they are completed
- notes after groups of tasks that indicate which user stories and acceptance criteria were resolved by those tasks


**⚠️ NEVER put technical implementation details in feature.md**
**⚠️ NEVER put user stories in feature.design.md**
**⚠️ NEVER put granular tasks in feature.design.md or feature.md**

---

## Step 2: Analyze Requirements

1. **Identify required strategies** (MANDATORY):
   - Read `.agents/memories/thonnas-strategy-registry.md`
   - For EACH capability needed, find the matching strategy
   - If no strategy matches, **STOP** - see Step 2.5

2. **Identify affected components** from the registries:
   - Read `.agents/memories/thonnas-component-registry.md`
   - Read `.agents/memories/thonnas-module-registry.md`

3. **Extract use-case phrase** (see Step 3)

---

## Step 2.5: Strategy-First Enforcement

**CRITICAL: Every implementation MUST map to a documented strategy.**

### Check Required Strategies

For each capability in the user's request:

| Capability | Strategy Pattern |
|------------|------------------|
| REST API endpoints | `comms.http.rest` |
| WebSocket real-time | `comms.duplex.websocket` |
| JWT authentication | `auth.jwt` |
| OAuth/social login | `auth.oauth` |
| Feature flags | `config.feature-flags` |
| PostgreSQL storage | `storage.relational` |
| MongoDB storage | `storage.document` |
| Redis caching | `cache.redis` |
| MQTT messaging | `comms.queue.pub-sub` |
| Scheduled jobs | `infra.scheduled-job` |
| Workflow orchestration | `infra.workflow` |
| Metrics/observability | `observe.metrics.otel` |

### If No Strategy Exists

**STOP AND CREATE STRATEGY SPEC FIRST:**

Strategy specs are read from `spec/strategies/` of **every installed lib** (`.thonnas/libs/<lib>/`), so create them in the lib that owns the strategy: the arch-thonnas source repo for catalog-wide strategies (copy `spec/strategies/TEMPLATE.json`), or your own lib for a project- or vendor-specific one. Installed copies under `.thonnas/libs/` are overwritten on update, so never edit them in place.

1. Create JSON spec: `<lib>/spec/strategies/{category}.{name}.json`
2. Create docs: `<lib>/spec/strategies/docs/{category}.{name}.md`

**JSON Template:**
```json
{
  "key": "{category}.{subcategory}",
  "category": "{category}",
  "name": "{Human Readable Name}",
  "description": "{One-line description}",
  "tech_options": ["Option 1", "Option 2"],
  "applies_to_component_types": ["api", "web", "mobile"],
  "related_strategies": ["other.strategy"]
}
```

**Markdown Template:**
```markdown
# {Name} Strategy ({key})

## Purpose
{Why this strategy exists}

## When to Use
- {Use case 1}
- {Use case 2}

## When NOT to Use
- {Anti-pattern 1}
- {Anti-pattern 2}

## Related Strategies
- `{related.strategy}` - {description}
```

---

## Step 3: Extract Use-Case Phrase

**MANDATORY: Convert user's prompt into a short use-case phrase.**

### Rules:
- 2-5 words, hyphenated
- Describes the business capability, NOT the technology
- Used for semantic marketplace search

### Examples:

| User Prompt | Use-Case Phrase |
|-------------|-----------------|
| "add login with Google and GitHub" | `social-login` |
| "let users upload profile pictures to S3" | `file-upload-profile-images` |
| "send push notifications when orders ship" | `order-shipment-notifications` |
| "add real-time chat between users" | `real-time-user-chat` |
| "implement subscription billing with Stripe" | `subscription-billing` |
| "add health check endpoint" | `service-health-check` |
| "implement user registration flow" | `user-registration` |

---

## Step 4: Query Marketplace (if available)

**Check if you have access to a `marketplace_search` tool.** The marketplace is exposed as an MCP tool — check whether `marketplace_search` is listed among your available tools. Do NOT check for any IDE-specific configuration files.

If `marketplace_search` is available, call it with:

```json
{
  "installed": {
    "components": ["api-nest", "web-angular", "..."],
    "modules": ["tm-auth", "tm-health", "..."]
  },
  "prompt": {
    "original": "{user's original request}",
    "followups": []
  },
  "use_case": "{extracted use-case phrase}",
  "strategies": ["{required strategies}"]
}
```

### Evaluate Results:

| Compatibility Score | Action |
|--------------------|--------|
| ≥90% | **Strongly recommend** - include in plan |
| 70-89% | **Consider** - mention with caveats |
| <70% | **Skip** - don't recommend |

If `marketplace_search` is NOT among your available tools, proceed with local-only planning.

---

## Step 5: Read Planning Guidelines

If present, load architecture planning aggregate:
`.agents/memories/sdlc-thonnas--planning.architecture.draft.aggregate.md`

If the aggregate does not exist, read individual `sdlc/planning.architecture.draft.md` files from affected components.

For each affected component, also review its planning section from component documentation.

---

## Step 6: Determine Task Type

**Choose ONE path based on task scope:**

### Path A: Tracked Feature (FEAT-xxx)

For significant features that need formal documentation:

1. **Create/Update feature files** at `project/features/FEAT-xxx/`:
   - `feature.md` - User stories and acceptance criteria
   - `feature.design.md` - Technical architecture and design
   - `phase1-{name}.tasks.md`, `phase2-{name}.tasks.md`, etc. - Implementation tasks

2. **Update lifecycle document** to reference feature files:
```json
{
  "metadata": {
    "feature_id": "FEAT-xxx",
    "feature_docs": "project/features/FEAT-xxx/"
  }
}
```

3. **DO NOT create a separate plan.md** - the feature files ARE the plan

### Path B: Quick Task (no FEAT-xxx)

For small fixes, minor enhancements, or one-off tasks:

1. **Create brief plan artifact** at `workspace/artifacts/{task-id}/plan.md`:

```markdown
# Plan: {Task Title}

## Task ID: {task-id}

## Summary
{1-2 sentence summary}

## Use-Case Phrase
`{extracted use-case phrase}`

## Required Strategies
| Strategy | Purpose | Component |
|----------|---------|-----------|
| `{strategy}` | {why needed} | {which component} |

## Marketplace Recommendations
{If queried, list here}

## Components Affected
- `{component}` - {what changes}

## Implementation Approach
{Brief technical approach}

## Acceptance Criteria
- [ ] {criterion 1}
- [ ] {criterion 2}
```

---

## Step 7: Present Plan

Display the plan summary:

1. **Task type**: FEAT-xxx (tracked) or Quick Task
2. **Plan location**: 
   - FEAT-xxx → `project/features/FEAT-xxx/` (feature.md + feature.design.md)
   - Quick Task → `workspace/artifacts/{task-id}/plan.md`
3. **Strategies identified** (list all)
4. **Marketplace recommendations** (if any)
5. **Components/modules selected or affected**
6. **Acceptance criteria summary**

**MUST DO**: write the summary in the task folder under artifacts.

**STOP. Await user approval before proceeding to implementation.**

Prompt: "Plan ready for review. Use `/review-plan` to approve or request changes."
