---
description: >-
  Regenerate aggregated AI rules from component .rulesync sources using the host
  wrapper (project root only)
---
# /rulesync — Full rules aggregation + rulesync generate

Use this when component `.rulesync/rules/`, prompts, or registry-related inputs changed and Cursor rules / `.cursorrules` must be rebuilt.

## Critical constraint

**Do not run `npx rulesync generate` (or `rulesync generate`) alone from the repo root.** That reads only the root `.rulesync/rules/` cache and **skips** aggregating rules from every `components/*/.rulesync/` tree. You **must** run the **pm-thonnas bash wrapper** first so aggregation runs, then rulesync runs inside that pipeline.

## Working directory

1. **`cd` to the monorepo project root** — the directory that contains **`components/pm-thonnas/`** (verify e.g. `test -f components/pm-thonnas/scripts/generate-rules.sh`).
2. Run all commands below **from that root**. Paths are relative to the root.

## Host command (preferred)

From project root:

```bash
bash components/pm-thonnas/scripts/generate-rules.sh
```

Optional:

```bash
bash components/pm-thonnas/scripts/generate-rules.sh --verbose
```

**`--verbose`** surfaces **`npm install`** noise and prints how **`thonnas`** resolves on **`PATH`** (helps when Cursor or non-login shells differ from your interactive terminal).

## What the wrapper does (high level)

`generate-rules.sh` installs **`components/pm-thonnas`** deps if needed, then runs **`npm --prefix components/pm-thonnas run rules:generate`** (cwd = repo root), which executes **`generate-rules.ts`** to:

1. Aggregates rules/commands/subagents from components into a temporary tree  
2. Runs registry/manifest generation (includes **`thonnas discover`**)  
3. Invokes **rulesync** and post-processing → **`.cursor/rules/`**, **`.cursorrules`**, **`components/pm-thonnas/docs/generated/`**, etc.

## Thonnas CLI

Discovery expects **`thonnas`** on **`PATH`** with **`discover`** (published CLI). If the wrong binary is picked up, set **`THONNAS_CLI`** to the full invocation before running (e.g. another shim path). Use **`--verbose`** on the wrapper to confirm what runs.

## Alternative (advanced)

From project root, after deps are installed:

```bash
npm --prefix components/pm-thonnas run rules:generate
```

Prefer **`generate-rules.sh`** so **`npm install`** and PATH diagnostics stay consistent.

## AI checklist

- [ ] Confirm cwd is **project root** (has **`components/pm-thonnas/scripts/generate-rules.sh`**).  
- [ ] Run **`bash components/pm-thonnas/scripts/generate-rules.sh`** (add **`--verbose`** if debugging PATH).  
- [ ] Do **not** instruct users to run **`npx rulesync generate`** by itself for full monorepo propagation.
