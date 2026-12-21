# cli-node-thonnas-cli: Code Review — CLI Conventions, Agnostic Commands, Crawling & Caching

Review CLI code changes for alignment with existing conventions (flags, environment variables), command agnosticism to project size, and efficient file/project crawling with caching or pre-aggregation where appropriate.

**This review only fires when `cli-node-thonnas-cli` is in `components_affected`.**

**This review prompt is self-contained.** All rules and checklists are embedded here — do not reference external files.

---

## 1. Flags & Global Options (CRITICAL)

### Canonical flag set

- **Global (program-level):** `--verbose`, `--debug`, `--quiet`, `--json`, `--dry-run`, `-y, --yes`, `--force`, `--use-local-packages [path]`, `--ai-provider <provider>`, `--skip-ai-validation`
- **Common per-command:** `-y, --yes`, `--json`, `-q, --quiet` (prefer `-q, --quiet` for "suppress non-error output")
- **Semantics:** `--quiet` = suppress non-essential output; `--json` = machine-readable; `--dry-run` = simulate only; `--yes` = skip confirmations; `--force` = skip safety checks

### Checks

- [ ] **No duplicate flag names:** New or modified commands do not introduce a flag name that already exists globally or on the same command with different meaning (e.g. no second `--quiet` with different behavior, no new `--env` that conflicts with existing `--env <name>` usage)
- [ ] **Consistent semantics:** Flags that share a name across commands share the same semantics (e.g. `--json` always means structured JSON output; `--yes` always skips confirmations)
- [ ] **No confusing reuse:** A flag is not reused for an unrelated purpose (e.g. `--component` means "filter/scope by component key" where used, not "enable component mode" elsewhere)
- [ ] **Global vs command-level:** Output/UX flags (`--json`, `--quiet`, `--yes`) are either global or consistently per-command; domain flags (`--component`, `--env`, `--ai-provider`) are on the commands that need them
- [ ] **Short options:** If a short option is used (e.g. `-y`, `-q`), it is consistent with existing usage (e.g. `-y` for yes, `-q` for quiet)

**Flag as CRITICAL if:**
- A new flag duplicates an existing flag name but with different behavior or meaning
- A flag name is reused in a way that would confuse users (e.g. `--component` meaning something different on another command)

**Flag as IMPORTANT if:**
- A command omits standard flags (`--json`, `--quiet`, `--yes`) where the command has confirmations or script-friendly output
- Semantics of a flag slightly diverge from the rest of the CLI without documentation

---

## 2. Environment Variables (CRITICAL)

### Canonical env vars (THONNAS_* prefix)

- `THONNAS_AI_PROVIDER` — AI provider (e.g. cursor, ollama-mistral:7b)
- `THONNAS_ENV` — Environment name (e.g. development); used by build and config flows
- `THONNAS_MODE` — Workspace vs project mode (workspace | project)
- `THONNAS_USE_LOCAL_PACKAGES` — Use local packages (true or path)
- `CLI_NODE_THONNAS_CLI_REGISTRY_URL` — Registry base URL (component-prefixed)
- `THONNAS_AUTH_TOKEN` / `THONNAS_REGISTRY_AUTH_TOKEN` — Registry auth (documented as THONNAS_REGISTRY_AUTH_TOKEN for CI)
- `THONNAS_CONFIG_IMPLEMENTATION` — Config implementation component key
- `THONNAS_DB_MIGRATE_IMPLEMENTATION` — DB migrate implementation key
- `THONNAS_SKIP_UPDATE_NOTIFIER` — Disable update notifier when set to 'true'
- `DEBUG` — Standard debug flag (may be used for stack traces etc.; not THONNAS_-prefixed)

### Resolution order

- When both a flag and an env var exist (e.g. `--ai-provider` and `THONNAS_AI_PROVIDER`), resolution order must be consistent: typically **flag → env → default**.

### Checks

- [ ] **THONNAS_ prefix:** New CLI-specific env vars use the `THONNAS_` prefix; no new unprefixed vars for CLI behavior unless matching existing convention (e.g. `DEBUG`)
- [ ] **No duplicate env vars:** New code does not introduce a new env var that duplicates an existing one with different semantics
- [ ] **Documentation:** Help text or docs mention the env var where it is the override (e.g. "default: env THONNAS_AI_PROVIDER")
- [ ] **Resolution order:** Flag-over-env-over-default is respected where both flag and env exist

**Flag as CRITICAL if:**
- A new env var reuses an existing name with different meaning
- A THONNAS_* env var is introduced without the THONNAS_ prefix for CLI behavior

**Flag as IMPORTANT if:**
- Env var is used but not documented in help or README
- Resolution order between flag and env is inconsistent with other commands

---

## 3. Command Agnosticism to Project Size (CRITICAL)

Commands must work on any project: zero components, one component, or many. They must not assume a fixed set of components or modules.

### Patterns

- **Discovery:** Use shared discovery from `src/lib/discovery.ts`: `discoverComponents()`, `discoverModules()`, `discoverAll()`, `discoverComponentsWithModule()`, `discoverBuildableUnits()` (build), etc. Do not implement parallel discovery that assumes a fixed layout.
- **Scoping:** When a command can target a subset, provide optional filters (e.g. `--component <key>`, `--module <key|*>`) so users can limit work without the command assuming which components exist.
- **Empty / missing:** Commands must tolerate: no `components/` dir, no thonnas-package.json, or no matching components (e.g. empty list, clear message, exit 0 or documented non-zero where appropriate).
- **No hardcoding:** Do not hardcode component keys or module names for "required" components; use discovery and optional filters.

### Checks

- [ ] **Discovery via src/lib:** Component/module enumeration uses `discovery.ts` (or build-orchestrator discovery helpers), not ad-hoc readdir/glob with different rules
- [ ] **Optional scope:** Commands that operate over multiple components support optional narrowing (e.g. `--component`, `--module`) and do not assume presence of specific components
- [ ] **Empty project:** Behavior with zero components is defined (no crash, clear output or exit code)
- [ ] **No required component list:** Logic does not depend on a fixed list of component keys (e.g. "cli-node-thonnas-cli", "config-thonnas") except where the command is explicitly for that component (e.g. producing the CLI tarball)

**Flag as CRITICAL if:**
- A command assumes a specific component or module always exists
- Discovery is reimplemented instead of using `discovery.ts` (or documented build/discovery helpers)
- Empty or minimal projects cause crashes or undefined behavior

**Flag as IMPORTANT if:**
- A command could support `--component`/`--module` to limit work but does not
- Error messages imply a fixed set of components

---

## 4. File & Project Crawling: Optimization and Caching (CRITICAL)

Crawling and filesystem access must be minimal and, where beneficial, cached or pre-aggregated so commands stay fast on large monorepos.

### Patterns

- **Single discovery pass:** Prefer one discovery pass (e.g. `discoverComponents()` then `discoverModules()` per component) and reuse the result; avoid multiple full scans for the same data.
- **Scoped reads:** When a user specifies `--component` or `--module`, restrict filesystem reads to that scope (e.g. do not scan all components then filter in memory if the CLI can scope earlier).
- **Cache when appropriate:** Use or extend existing caches (e.g. `PackageCache` in registry-client, package-loader's `.thonnas/cache/`) for data that is expensive to compute and stable within a run or across runs.
- **Pre-aggregate:** If the same derived data (e.g. list of build units, component keys) is needed in several places in a command, compute it once and pass it through; avoid repeated discovery or repeated readdir/readFile for the same inputs.
- **Avoid redundant reads:** Do not re-read the same file (e.g. thonnas-package.json) multiple times in one command when one read and reuse is sufficient.
- **Stick to conventions:** Project and cache paths live under `.thonnas/` (e.g. `.thonnas/dev-links.json`, `.thonnas/cache/`, `.thonnas/config-backup.*.json`); do not introduce new top-level or scattered cache locations without reason.

### Checks

- [ ] **No redundant discovery:** The command does not call `discoverComponents()` (or equivalent) multiple times in the same run for the same project root without caching or passing the result
- [ ] **Scoped when possible:** With `--component` or similar, filesystem access is limited to that component (and its modules) rather than scanning everything then filtering
- [ ] **Reuse parsed data:** Parsed config (e.g. thonnas-package.json) is read once per path and reused; not re-read in a loop or in multiple helpers without passing the value
- [ ] **Cache or pre-aggregate:** Expensive or repeated work (e.g. registry metadata, handler resolution, discovery results) uses an existing cache or a single pre-aggregated structure per run where it improves performance
- [ ] **No unnecessary full-tree walks:** New code does not add full-tree walks (e.g. recursive readdir over entire repo) when discovery or scoped reads are sufficient
- [ ] **.thonnas for state/cache:** New cache or state files use `.thonnas/` (or documented exception)

**Flag as CRITICAL if:**
- Discovery or equivalent full scan is invoked repeatedly in one command without reuse or cache
- A new full-repo or full-components walk is introduced where discovery + optional scoping would suffice
- Same file is read many times in one run where one read would do

**Flag as IMPORTANT if:**
- A command could reuse discovery/cache but currently recomputes on every use
- New cache/state is written outside `.thonnas/` without a documented reason

---

## 5. Findings Format

Report each finding as:

```markdown
### F-{number}: {Title}

**Severity:** CRITICAL | IMPORTANT | NICE-TO-HAVE
**Section:** Flags | Env vars | Agnosticism | Crawling & caching
**Description:** {what's wrong or missing}
**Recommendation:** {specific action to fix it}
```

---

## Quick reference: existing flag/env usage

- **Global:** `--verbose`, `--debug`, `--quiet`, `--json`, `--dry-run`, `-y, --yes`, `--force`, `--use-local-packages`, `--ai-provider`, `--skip-ai-validation`
- **Common command:** `-y, --yes`, `--json`, `-q, --quiet`; domain: `--env <name>`, `--component <key>`, `--module <key|*>`, `--dist`, `--dry-run`, etc.
- **Env:** `THONNAS_AI_PROVIDER`, `THONNAS_ENV`, `THONNAS_MODE`, `THONNAS_USE_LOCAL_PACKAGES`, `CLI_NODE_THONNAS_CLI_REGISTRY_URL`, `THONNAS_REGISTRY_AUTH_TOKEN`, `THONNAS_CONFIG_IMPLEMENTATION`, `THONNAS_DB_MIGRATE_IMPLEMENTATION`, `THONNAS_SKIP_UPDATE_NOTIFIER`
- **Discovery:** `discoverComponents()`, `discoverModules()`, `discoverAll()`, `discoverBuildableUnits()` (build-orchestrator); optional scoping via `--component`, `--module`
- **Caching:** Registry `PackageCache`, package-loader `.thonnas/cache/`; state under `.thonnas/` (e.g. `dev-links.json`, `config-backup.*.json`)

