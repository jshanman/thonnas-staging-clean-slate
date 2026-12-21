# Additional Conventions Beyond the Built-in Functions

As this project's AI coding tool, you must follow the additional conventions below, in addition to the built-in functions.

## Rulesync Rule Aggregation Workflow

**IMPORTANT:** AI workflow files (rules, commands, prompts) are owned by packages under `components/*` and libs under `.thonnas/libs/*`. Sync them with the Thonnas CLI — do not call `rulesync generate` directly.

### How It Works

1. **Source of truth:** Each package maintains rules in `{package}/.rulesync/rules/*.md` and lifecycle guidance in `{package}/sdlc/` (`{stage}.{phase}.md` with phases `draft`, `review`, `verify`; role guidance in `sdlc/roles/{role}/`). `publish.md` (the final stage, run after every phase of a feature is done) and `learnings.*` are stage-level files in the same folder. Packages that have not moved yet keep these files in the legacy `{package}/docs/thonnas-prompts/`, which is still read; `sdlc/` wins when a file exists in both.
2. **Entry point (canonical):** from the **Thonnas project root**, run:
   ```bash
   thonnas ai sync
   ```
3. **Compat wrapper (optional):** `bash .thonnas/libs/sdlc-thonnas/scripts/generate-rules.sh` (or `npm run rules:generate` inside the sdlc-thonnas package) delegates to `thonnas ai sync`
4. **Host requirements:** Node.js 20+, **`thonnas` CLI on PATH** (or `THONNAS_CLI`), and bash on Windows (Git Bash)

### When Editing Rules or Prompts

**After editing any package `.rulesync/` rule or `sdlc/` file, run:**

```bash
thonnas ai sync
```

**DO NOT run `npx rulesync generate` directly** — that skips package aggregation and uses stale copies.

### Common Mistake

If you edit a component rule and run only `rulesync generate`, your changes may not appear because sync aggregation was skipped. Always use `thonnas ai sync`.

### Script Architecture

- `thonnas ai sync` — **Supported** generator for agentsmd/cursor (and related targets)
- `scripts/generate-rules.sh` (sdlc-thonnas) — thin compatibility wrapper → `thonnas ai sync`
- `scripts/build.sh` — package build installs deps then runs the wrapper
- Legacy `generate-rules.ts` / `scripts/lib/` — retained for reference; do not treat as the project entrypoint

## Simulated Subagents

Simulated subagents are specialized AI assistants that can be invoked to handle specific types of tasks. In this case, it can be appear something like custom slash commands simply. Simulated subagents can be called by custom slash commands.

When users call a simulated subagent, it will look for the corresponding markdown file, `.cursor\subagents\{subagent}.md`, and execute its contents as the block of operations.

For example, if the user instructs `Call planner subagent to plan the refactoring`, you have to look for the markdown file, `.cursor\subagents\planner.md`, and execute its contents as the block of operations.
