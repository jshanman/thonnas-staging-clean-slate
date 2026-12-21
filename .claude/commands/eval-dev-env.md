---
description: >-
  Evaluate development environment and recommend rulesync targets, MCP servers,
  and Pare tool configuration
---
# /eval-dev-env - Development Environment Evaluation

Evaluate the developer's operating system, IDE, rulesync configuration, MCP servers, and project tooling. Output a personalized recommendation report with actionable suggestions for optimizing token usage, MCP server selection, and rulesync target coverage.

## When to Use

- Setting up a new development environment for a Thonnas project
- After cloning the monorepo on a new machine
- When switching IDEs or adding a new AI coding tool
- Periodically to check for new optimization opportunities (new Pare packages, new rulesync targets)
- When wanting to evaluate token usage

## Execution Steps

### Step 1: Detect Environment

Run the following shell commands (read-only) and record the results:

1. **Operating system**:
   - Run `uname -s` (or check `$OS` / `$OSTYPE` on Windows Git Bash)
   - Classify as: `windows`, `macos`, or `linux`

2. **Shell**:
   - Check `$SHELL` environment variable
   - On Windows: detect if running in Git Bash (MSYS), PowerShell, or cmd
   - Check `$MSYS_NO_PATHCONV` (Windows only — needed for Docker commands)

3. **Node.js version**:
   - Run `node --version`
   - If Node.js >= 20 is installed: Pare MCP tools will work
   - If Node.js is not installed or < 20: Pare MCP tools will be unavailable
     (this is fine — the IDE falls back to shell commands with no latency impact)
   - Note: Node.js is **optional** for the Thonnas stack (Docker-first philosophy)
     but **required for Pare MCP servers** since they run on the host via npx

4. **IDE detection**:
   - Infer from context: which built-in tools are available to you?
   - Cursor: has Grep, Glob, SemanticSearch, Read, ReadLints, Shell, Write, StrReplace, Task, WebSearch, WebFetch, browser tools
   - Claude Code: has Read, Write, Bash, Glob, Grep, TodoWrite
   - Cline: has shell + file read/write tools
   - Other: note which tools are available

5. **Docker availability**:
   - Run `docker --version` (check if Docker is installed)
   - Run `docker compose version` (check if compose is available)

### Step 2: Evaluate Token Usage

Measure the current token footprint of the project's AI configuration. These are tokens consumed **every message** before any user content.

#### 2a: Always-Loaded Rules

1. **Read** `.cursorrules` and note its file size and line count
2. **Estimate tokens**: divide character count by 4 (~4 chars/token)
3. **Read** `.cursor/rules/` directory and classify each rule:
   - `alwaysApply: true` → loaded every message (high cost)
   - Glob-matched → loaded only when matching files are in context (lower cost)
4. **Flag** any always-applied rules over 1500 characters (the project convention limit)
5. **Flag** rules that could be condensed or converted from always-applied to glob-matched

#### 2b: MCP Tool Descriptions

1. **Read** `.cursor/mcp.json` and count the number of configured MCP servers
2. Each MCP server registers multiple tools — each tool's name, description, and input schema consumes tokens in the agent's system prompt
3. **Estimate** MCP tool token overhead:
   - Pare servers: ~15 tools each for git/docker, ~9 for npm/test → estimate ~50-60 tools from Pare
   - Other servers: count tools per server
   - Rough estimate: ~50-100 tokens per tool (name + description + schema)
4. **Flag** if total MCP tool count is high (>80 tools) — consider using `PARE_{SERVER}_TOOLS` env vars to limit per-server tools

#### 2c: Commands and Subagents

1. **Count** files in `.cursor/commands/` — these are NOT loaded per-message (only on invocation), so they don't impact token usage
2. **Count** files in `.cursor/agents/` and `.cursor/subagents/` — same, only loaded on invocation
3. Report counts for awareness but note they have zero per-message cost

#### 2d: Token Budget Summary

Compile a summary:

```
TOKEN USAGE ESTIMATE (per message)
  .cursorrules (always-loaded):     ~{X} tokens ({Y} KB, {Z} lines)
  Always-applied rules (other):     ~{X} tokens ({N} rules)
  MCP tool descriptions:            ~{X} tokens ({N} tools across {M} servers)
  ─────────────────────────────────
  Total baseline overhead:          ~{X} tokens per message

  Conditional rules (glob-matched): ~{X} tokens ({N} rules, loaded on demand)
  Commands:                         {N} commands (zero per-message cost)
  Subagents:                        {N} subagents (zero per-message cost)
```

If total baseline overhead exceeds ~10,000 tokens, flag as "high" and recommend optimization.

#### 2e: Token Optimization Opportunities

Identify and list any of these opportunities:

- **Oversized always-applied rules**: rules exceeding the 1500-char convention
- **Rules that could be glob-matched**: always-applied rules that only apply to specific file types or components
- **Unused MCP servers**: servers that are configured but the project doesn't use the underlying tool
- **Pare tool filtering**: if many Pare tools are registered but rarely used, suggest `PARE_{SERVER}_TOOLS` env vars to limit
- **Pare token savings**: estimate how many tokens Pare saves on typical shell operations vs the cost of registering Pare tools

### Step 3: Audit Rulesync Configuration

1. **Read** `rulesync.jsonc` from the project root
2. **Extract** the current `targets` array
3. **Compare** against the full list of supported rulesync targets:
   - `cursor` — Cursor IDE
   - `claudecode` — Claude Code CLI
   - `cline` — Cline extension
   - `windsurf` — Windsurf IDE
   - `copilot` — GitHub Copilot (VS Code)
   - `geminicli` — Gemini CLI
   - `codexcli` — OpenAI Codex CLI
   - `roo` — Roo Code
   - `zed` — Zed editor
   - `junie` — JetBrains Junie
   - `agentsmd` — AGENTS.md (generic)
   - `kiro` — Kiro IDE
4. **Note** which targets are configured vs which the developer might use
5. **Key insight**: Adding a rulesync target automatically propagates MCP config and rules to that IDE's config files

### Step 4: Audit MCP Server Configuration

1. **Read** `components/pm-thonnas/.rulesync/mcp.json`
2. **List** currently configured MCP servers
3. **Evaluate** each of the 14 available Pare packages against project needs:

#### Pare Package Evaluation Matrix

For each package, check whether the project uses the underlying tool and whether the current IDE already has a built-in alternative:

**@paretools/git**
- Project uses git: **Always yes** (every project)
- IDE built-in alternative: No IDE has structured git output
- Recommendation: **Always include**
- Token savings: Up to 92% on git log

**@paretools/docker**
- Check: Does `docker-compose.yml` or any `Dockerfile` exist in `components/`?
- IDE built-in: None
- Recommendation: **Include if Docker is used**
- Token savings: Up to 95% on docker build

**@paretools/npm**
- Check: Do `package.json` files exist?
- IDE built-in: None
- Recommendation: **Include if npm/node project**
- Token savings: Up to 83% on npm install

**@paretools/test**
- Check: Are jest/vitest/mocha/pytest configs present? (jest.config.*, vitest.config.*, .mocharc.*, pytest.ini, pyproject.toml)
- IDE built-in: None
- Recommendation: **Include if tests exist**
- Token savings: Up to 80% on test runs

**@paretools/build**
- Check: Is `tsconfig.json` present? Are esbuild/vite/webpack configs present?
- IDE built-in: None
- Recommendation: **Include if TypeScript/build tools used** (moderate value)
- Token savings: Up to 68% on build errors

**@paretools/github**
- Check: Does `.github/` directory exist? Are there workflows, PR templates?
- IDE built-in: None (Cursor has `gh` via Shell but raw output)
- Recommendation: **Include if GitHub workflows used** (moderate value)
- Token savings: Moderate on PR/issue views

**@paretools/search**
- Check: Is ripgrep (`rg`) or `fd` used?
- IDE built-in:
  - Cursor: **YES** — has Grep, Glob, SemanticSearch → **SKIP**
  - Claude Code: has Glob, Grep → **LOW VALUE**
  - Cline: **NO** built-in search → **INCLUDE**
  - Others: evaluate per IDE
- Recommendation: **IDE-dependent**

**@paretools/lint**
- Check: Is eslint/prettier/biome configured?
- IDE built-in:
  - Cursor: **YES** — has ReadLints → **SKIP**
  - Others: **NO** → **INCLUDE if linting is used**
- Recommendation: **IDE-dependent**

**@paretools/go**
- Check: Does `go.mod` exist in any component? (e.g., `components/api-go/`)
- IDE built-in: None
- Recommendation: **Include if Go components exist** (optional)
- Token savings: Moderate

**@paretools/python**
- Check: Does `requirements.txt`, `pyproject.toml`, or `Pipfile` exist?
- IDE built-in: None
- Recommendation: **Include if Python is used**

**@paretools/cargo**
- Check: Does `Cargo.toml` exist?
- IDE built-in: None
- Recommendation: **Include if Rust is used**

**@paretools/http**
- Recommendation: **Skip** — rarely used by AI agents directly

**@paretools/make**
- Check: Does `Makefile` or `justfile` exist?
- Recommendation: **Include if make/just is used** (low priority)

### Step 5: Platform-Specific Checks

**Windows:**
- Verify MCP configs use `cmd /c npx` wrapper (not bare `npx`)
- Check if `MSYS_NO_PATHCONV=1` is set (needed for Docker commands from Git Bash)
- If not set, recommend adding to `~/.bashrc`:
  ```bash
  export MSYS_NO_PATHCONV=1
  ```

**macOS / Linux:**
- Verify MCP configs use direct `npx` (no `cmd /c` wrapper)
- If configs have `cmd /c` wrapper, flag as incorrect for this platform
- Correct format:
  ```json
  {
    "command": "npx",
    "args": ["-y", "@paretools/git"]
  }
  ```

**Node.js version:**
- If not installed: note that Pare MCP servers will be unavailable (optional — no impact on core workflows)
- If < 20: note that Pare requires Node.js >= 20 and servers will fail to start
- If >= 20: Pare MCP servers are fully supported

### Step 6: Audit Pare Rule for IDE Fit

Read `components/pm-thonnas/.rulesync/rules/pare-tools.md` and evaluate whether it aligns with the detected IDE:

**Check 1: Are currently configured Pare servers appropriate for this IDE?**

The 4 default servers (git, docker, npm, test) are universally valuable — no IDE has structured built-in alternatives for these. Mark as OK.

**Check 2: Are there Pare packages that would be valuable for this IDE but are NOT configured?**

Based on the IDE capability reference (see end of this file), evaluate:

- **File search** (`@paretools/search`):
  - Cursor: SKIP (has Grep, Glob, SemanticSearch)
  - Claude Code: LOW VALUE (has Glob, Grep)
  - Cline/Gemini CLI/Codex CLI: RECOMMEND (no built-in search)
  - Others: evaluate per capability

- **Linting** (`@paretools/lint`):
  - Cursor: SKIP (has ReadLints)
  - All others: RECOMMEND if project uses eslint/prettier/biome

- **Build** (`@paretools/build`):
  - All IDEs: RECOMMEND if project uses TypeScript builds (no IDE has structured build output)

- **GitHub** (`@paretools/github`):
  - All IDEs: RECOMMEND if project uses GitHub (no IDE has structured PR/issue output)

**Check 3: Does the rule text need updating?**

The rule should be IDE-agnostic. If it references specific IDE tool names (e.g., "use Grep", "use ReadLints"), flag this as needing a fix and propose updated text.

Include rule audit findings in the report output under a "PARE RULE AUDIT" section.

### Step 7: Generate Recommendations Report

Output the following structured report. Use the actual values discovered in Steps 1-6.

```
================================================================
  Development Environment Evaluation Report
================================================================

ENVIRONMENT
-----------
  OS:           {Windows 10 / macOS 14 / Ubuntu 22.04}
  Shell:        {bash (Git Bash) / zsh / powershell}
  Node.js:      {version} {OK if >= 20, WARN if < 20}
  IDE:          {Cursor / Claude Code / Cline / etc.}
  Docker:       {available / not available}
  MSYS_NO_PATHCONV: {set / not set (Windows only)}

TOKEN USAGE (per message)
-------------------------
  .cursorrules (always-loaded):     ~{X} tokens ({Y} KB, {Z} lines)
  Always-applied rules (other):     ~{X} tokens ({N} rules)
  MCP tool descriptions:            ~{X} tokens ({N} tools, {M} servers)
  ─────────────────────────────────
  Total baseline overhead:          ~{X} tokens per message
  Assessment:                       {OK / HIGH — recommend optimization}

  Conditional rules (glob-matched): ~{X} tokens ({N} rules, on-demand)
  Commands / Subagents:             {N} commands, {N} subagents (zero cost)

  Token optimization opportunities:
    {! Oversized rule: {name} — {X} chars, exceeds 1500-char limit}
    {! Rule could be glob-matched: {name} — only relevant for {pattern}}
    {? Consider PARE_{SERVER}_TOOLS to limit registered tools}

  Pare net token impact:
    Tool registration cost:         ~{X} tokens added to every message
    Estimated savings per session:  ~{X} tokens saved on shell operations
    Net impact:                     {POSITIVE / NEGATIVE — worth it?}

RULESYNC TARGETS
----------------
  Current:      {list of current targets}
  Recommended:
    {+ target    -- reason to add}
    {= target    -- already configured, OK}

  Note: Adding a target propagates MCP config + rules to that
  IDE automatically via generate-rules.sh.

MCP SERVERS — PARE TOOLS
-------------------------
  Currently configured:
    {list of configured Pare servers}

  Recommendations:
    {+ @paretools/X    [HIGH]     -- reason}
    {+ @paretools/Y    [MODERATE] -- reason}
    {= @paretools/Z    [SKIP]     -- reason (IDE has built-in)}
    {? @paretools/W    [OPTIONAL] -- reason}

  Config snippet for recommended additions:
    {JSON snippet with correct platform wrapper}

MCP SERVERS — OTHER
-------------------
  {thonnas-marketplace: status}
  {any other MCP servers: status}

PARE RULE AUDIT
---------------
  Rule file: components/pm-thonnas/.rulesync/rules/pare-tools.md
  IDE-agnostic:  {YES / NO — flag if rule references specific IDE tools}
  Default servers (git, docker, npm, test): {OK for all IDEs}
  IDE-specific recommendations:
    {+ @paretools/search  -- this IDE lacks built-in search}
    {+ @paretools/lint     -- this IDE lacks built-in linting}
    {= @paretools/search  -- SKIP, this IDE has built-in search}

PLATFORM NOTES
--------------
  {any platform-specific warnings or recommendations}

ESTIMATED TOKEN SAVINGS
-----------------------
  Current config:          ~{X}% reduction on shell operations
  With recommendations:    ~{Y}% reduction on shell operations

================================================================
  To apply: Edit .rulesync/mcp.json, then run:
  bash components/pm-thonnas/scripts/generate-rules.sh
================================================================
```

### Step 8: Offer to Apply Changes

After presenting the report, ask the user:

```
Would you like me to:
[A] Apply all recommended changes to .rulesync/mcp.json
[P] Apply only specific recommendations (you pick)
[N] No changes — just keep the report for reference
```

If the user chooses A or P:
1. Update `components/pm-thonnas/.rulesync/mcp.json` with the selected MCP server additions
2. Use the correct platform wrapper (cmd /c for Windows, direct npx for macOS/Linux)
3. Add `description` field to each new server entry
4. If the rule audit found IDE-specific issues, update `components/pm-thonnas/.rulesync/rules/pare-tools.md` accordingly
5. Remind user to run `bash components/pm-thonnas/scripts/generate-rules.sh` to propagate all changes

## What This Command Does NOT Do

- Does NOT modify any files without user confirmation
- Does NOT run generate-rules.sh (user must do this manually)
- Does NOT install npm packages
- Does NOT change rulesync.jsonc targets (only recommends)
- Does NOT start or stop any services
- Does NOT evaluate code quality or architecture — only dev environment tooling

## IDE Capability Reference

This reference helps the command determine which Pare tools add value per IDE:

```
IDE              File Search    File Read   Linting      Git/Docker/npm
-------          -----------    ---------   -------      --------------
Cursor           Rich           Rich        ReadLints    Shell only
Claude Code      Glob+Grep      Read        None         Bash only
Cline            Shell-based    Shell-based None         Shell only
Windsurf         Moderate       Moderate    None         Shell only
VS Code Copilot  Moderate       Moderate    None         Shell only
Gemini CLI       None           Basic       None         Shell only
Codex CLI        Basic          Basic       None         Shell only
Roo Code         Basic          Basic       None         Shell only
Zed              Basic          Basic       None         Shell only
```

Key: "Rich" = purpose-built tool with structured output.
     "None" = no built-in, relies on shell commands.
     "Shell only" = uses raw shell output (Pare adds high value here).
