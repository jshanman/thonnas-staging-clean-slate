---
description: Create project-scoped plan and AI-context summary from a project vision prompt
---
# /init - Project Initialization Command

Generate a comprehensive project plan and AI-context optimized summary from a project description or vision prompt. This is **project-scoped** (not feature-scoped): no branch validation, no feature ID required.

## Workflow Position

```
[/init] ←── YOU ARE HERE (project-level, runs before features)
     ↓
/plan-req (for each feature)
     ↓
...
```

## Prerequisites

- User has provided a project description, vision, or scope prompt
- No branch requirement — can run on any branch

## Plan Mode (recommended)

If your IDE supports Plan Mode (e.g., Cursor: Shift+Tab in agent input), suggest using it to structure this project planning task. Plan Mode helps:
- Research the codebase and docs
- Ask clarifying questions interactively
- Produce an editable plan before execution

## Execution Steps

### Step 0: Ask Clarifying Questions (minimum 5)

**Before generating any output, ask at least 5 clarifying questions.** Example categories:

1. **Problem Statement**: What is the core problem? Who experiences it today?
2. **Customers**: Primary and secondary customer segments? Internal vs external?
3. **North Star Vision**: What does success look like in 6–12 months?
4. **Goals**: Primary and secondary goals? Any explicit non-goals?
5. **Cost Constraints**: Budget, timeline, headcount, or technical limits?
6. **MVP Definition**: What is the minimum viable first release?
7. **Launch Plan**: Soft launch vs full launch? Rollout strategy?
8. **Prioritized Features**: Rough feature list and priority order?
9. **Phases**: High-level phases (e.g., Discovery, MVP, Scale)?

### Step 1: Create project/ Structure

Create the following directories if they do not exist:

- `project/.rulesync/rules/`
- `project/docs/`
- `project/features/`
- `.thonnas/` (for LLM preferences; optional)

### Step 1.5: Configure LLM preferences (optional)

If the project uses ai-runner-thonnas (planning workflows, reviews), configure available LLMs and fallback chain so the user doesn't need to edit thonnas-skill.json:

**Option A: .thonnas/llm-preferences.json**

Create `.thonnas/llm-preferences.json`:

```json
{
  "fallback_chain": ["claude-cli", "cursor-cli", "ollama"],
  "models": {
    "claude-cli": "claude-sonnet-4-20250514",
    "cursor-cli": "gemini-3-flash",
    "ollama": "deepseek-r1:8b"
  }
}
```

**Option B: Environment variables**

Set in `.env` or `.env.development`:

- `AI_RUNNER_LLM_FALLBACK_CHAIN=claude-cli,cursor-cli,ollama`
- `AI_RUNNER_LLM_MODELS={"claude-cli":"claude-sonnet-4-20250514","cursor-cli":"gemini-3-flash","ollama":"deepseek-r1:8b"}`
- `AI_RUNNER_DEFAULT_LLM_PROVIDER=claude-cli` (optional; default when 'auto' resolves)

These override thonnas-skill.json values. Per-stage provider/model overrides go in `components/ai-runner-thonnas/.../thonnas-config.json` under `lifecycle_stage_providers`.

### Step 2: Generate Full Plan

Create `project/docs/project-plan.md` with these sections (from Amazon PR/FAQ, PMBOK, PRD conventions):

| Section | Purpose |
|---------|---------|
| **Problem Statement** | Core problem, customer POV, why it matters |
| **Customer(s)** | Primary/secondary segments, precisely defined |
| **North Star Vision** | Success in 6–12 months |
| **Project Announcement / Press Release** | 1-paragraph "future press release" (Amazon PR/FAQ) |
| **Goals** | Primary/secondary/non-goals, SMART success criteria |
| **Tenets / Guiding Principles** | Non-negotiable values, decision principles |
| **Competitive Landscape** | What customers use today; differentiation |
| **Assumptions** | What must be true for success |
| **Risks / Anti-Success** | Top reasons this might fail |
| **Cost Constraints** | Budget, timeline, headcount, technical limits |
| **Stakeholders** | Key stakeholders and roles |
| **MVP Definition** | Minimum viable first release |
| **Launch Plan** | Soft vs full launch, rollout strategy |
| **Prioritized Feature List** | Rough feature list and priority order |
| **Very High-Level Phases** | Discovery, MVP, Scale, etc. |
| **External FAQ (optional)** | Customer-facing Q&A |
| **Internal FAQ (optional)** | TAM, economics, dependencies |

### Step 3: Generate AI-Context Optimized Summary

Create `project/.rulesync/rules/project-plan.mdc` (or `.md`):
- Token-efficient summary (≤1500 chars preferred)
- Include: problem, customers, north star, goals, MVP, top 3 risks, top 5 features
- This file is aggregated into global AI context by `generate-rules.sh`

### Step 4: Instruct User

```
✅ Project plan generated

📁 Output:
- Full plan: project/docs/project-plan.md
- AI context: project/.rulesync/rules/project-plan.mdc

📋 Next Steps:
1. Review project-plan.md
2. Run `bash components/pm-thonnas/scripts/generate-rules.sh` to include project plan in AI context
3. (Optional) Configure LLM preferences in `.thonnas/llm-preferences.json` or env vars (see Step 1.5)
4. Create feature branch and run /plan-req for each feature
```

## What This Command Does NOT Do

- ❌ Create feature sessions (use `/plan-req` per feature)
- ❌ Validate git branch
- ❌ Generate architecture or task breakdowns
- ❌ Write implementation code

