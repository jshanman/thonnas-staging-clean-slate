---
description: >-
  Author-mode phase learnings — update design and apply package prompt
  improvements
---
# /author-apply-learnings {n} - Author Learnings Command (Per-Phase)

Author-mode twin of `/apply-learnings`. Same learnings + design-update loop, then apply **Prompt Improvement Briefs** into **writable package source** (steward agent preferred).

**Mode:** author — edits package `sdlc` / optional `.rulesync/rules` after confirmation. Consumers must use `/apply-learnings` (MCP) instead.

**Strategy:** `sdlc.learnings.prompt-improvements`  
**Schema:** `spec/schemas/thonnas-prompt-improvement-brief.v1.schema.json` (sdlc-thonnas)

## Workflow Position

```
/verify {n}
     ↓
[/author-apply-learnings {n}]  ← authors / package worktrees
     ↓
thonnas ai sync
     ↓
/plan-tasks {n+1}
```

Use this when you own the packages touched in the phase (component/module/lib source checkouts or monorepo worktrees). Do **not** use this to mutate `.thonnas/libs` install copies in an app project — clone/link the package source first.

## Prerequisites

Same soft verification checks as `/apply-learnings {n}`.

Additionally:

- At least one impacted package has a **writable source path** (component under `components/`, lib checkout, or explicit worktree) — not only an installed `.thonnas/libs/{key}` copy unless that path is your intentional editable junction to source.

## Shared Steps (1–5)

Execute **Steps 1–5** exactly as documented in `/apply-learnings` (session resume, load context, generate `learnings.md`, design update proposals with confirmation, append cumulative learnings).

Differences while loading context:

- Also read `sdlc/learnings.prompt-improvements.md`
- Prefer package source trees for impacted keys when resolving writable paths

## Step 5b: Prompt Improvement Brief (AUTHOR — REQUIRED)

1. Build `phases/phase-{n}/prompt-improvements.json` with `"mode": "author"` and schema-valid `improvements[]`.
2. For each package in `packages[]`, set `writableSourcePath` to the editable package root.
3. Write `phases/phase-{n}/prompt-improvements.md` summary.
4. **Guardrail:** if an impacted package is only available as a non-writable installed copy, **STOP** for that package — tell the user to open the package source worktree or fall back to `/apply-learnings` + MCP for that key. Continue with other writable packages.

## Step 5c: Apply via Package Steward Agents

For each distinct `packageKey` in the brief:

1. Locate steward agent:
   - `{writableSourcePath}/.rulesync/agents/{packageKey}-agent.md`
   - or `.cursor/agents/{packageKey}-agent.md` / `{packageKey}--{packageKey}-agent.md` after sync
2. If steward exists: invoke it with the brief slice for that `packageKey` (Task/subagent). The steward proposes prompt (and optional rule) edits; **confirm with the user** before writing.
3. If steward is missing: propose concise diffs to the listed `stageTargets` under `{writableSourcePath}/sdlc/` yourself, still requiring user confirmation.
4. After accepted writes: run `thonnas ai sync` from the **project root** that consumes those packages (or the package repo root if standalone).
5. Optionally mirror the brief to marketplace MCP for telemetry (`submission.status=submitted`) — never treat MCP as a substitute for local author edits.

### Steward non-negotiables (enforce even if agent is missing)

- Only edit files under that package’s writable root
- Prefer prompts over always-on rules
- Keep bullets short; honor `nonGoals`
- Do not introduce vendor-named constructs or mega-helper cross-stack hacks when the package forbids them

## Step 6: Update Lifecycle State

Same as `/apply-learnings` Step 6, plus:

- `prompt_improvements_path`
- `prompt_improvements_submission`: `applied_local` | `submitted` | `partial` | `skipped` | `failed`
- `prompt_improvements_packages_updated`: list of package keys whose prompts/rules changed

## Step 7: Instruct User on Next Steps

```
✅ Phase {n} author learnings captured!

📋 Summary:
- Learnings: {count}
- Design updates applied: {count}/{total}
- Prompt improvements applied: {packages updated}
- thonnas ai sync: {ran|skipped}

📁 Artifacts:
- phases/phase-{n}/learnings.md
- phases/phase-{n}/prompt-improvements.json
- Updated package prompts under writable source paths

🚀 Next:
1. Review updated feature.design.md Phase {N+1}
2. Run `/plan-tasks {n+1}`
3. Commit package prompt/rule changes in each package’s source repo
```

## What This Command Does NOT Do

- ❌ Consumer MCP-only feedback without local package edits (that's `/apply-learnings`)
- ❌ Edit other packages’ trees from a steward for package A
- ❌ Skip user confirmation for prompt/rule writes
- ❌ Implement the marketplace receiver endpoint
