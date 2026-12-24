---
description: >-
  Extract an inline tm- module, preserve target/dependency wiring, repair
  blocked files, verify twice
---
# /module-extract — Module repo extraction (inline provider + clean wiring)

Run **`thonnas module extract`** from the monorepo workspace with **`--ai-provider inline`** so the CLI copies module trees and metadata, **defers** component wiring to **`.thonnas/tmp/module-extract-inline/`** (`TASKS.md` + per-file prompts), then have **this session** execute those tasks and run **two verification passes** (post-CLI, post-tasks).

The host AI must not copy raw workspace wiring into the extracted module repo. Every target wiring file must be the clean component baseline plus only the target module and its direct module dependency wiring.

## CLI reference (source of truth)

Implementation lives in the Thonnas CLI repo:

- **Command:** `components/cli-node-thonnas-cli/src/commands/module/extract.ts`
- **Inline bundle:** `components/cli-node-thonnas-cli/src/commands/module/inline-extract-wiring.ts` — paths **`.thonnas/tmp/module-extract-inline`**, `TASKS.md`, `prompts/*.md`

Workspace = **current working directory**; module repo path is passed with **`--to`**. Older docs may mention `--from` / `--target`; current CLI uses **`--to`**.

## What `module extract` does with `--ai-provider inline`

1. Same discovery, temp staging, and copy to the **`--to`** module repo as the live-AI path for **module-owned files** and metadata (`thonnas-package.json`, `component-compatibility.json`).
2. For each **component wiring** file: CLI fetches **registry baseline**, writes a **prompt** under `.thonnas/tmp/module-extract-inline/prompts/` and appends a row to **`TASKS.md`**; it **does not** write that wiring file under `components/<component>/...` in the target until something applies the result (this agent session, or a future `inline-resume` flow).
   - **Missing baseline file policy:** if the component package is reachable but the specific wiring file is absent from the published baseline, extraction should **not halt**. Treat the missing baseline as an empty `/dev/null` baseline, emit a deferred inline task/prompt that creates the file as a patch, and clearly mark it for manual review. The developer will catch false positives or unnecessary create-file patches during code review.
3. On success the CLI prints **NEXT STEPS** with the **absolute path** to `TASKS.md`, and with **`--json`** includes `inline_tasks_path`, `inline_prompts_dir`, and `inline_wiring_deferred`.

## Keep-set invariant (critical)

Before applying any deferred wiring task, compute the module keep set:

1. **Target module:** the module being extracted, e.g. `tm-user`.
2. **Direct module dependencies:** read each discovered target module's original `thonnas-package.json`; collect package names under root-level `"dependencies"` only; convert `@thonnas/tm-foo` to `tm-foo`.

Do **not** add component packages from `"optionalDependencies"` to the keep set. Do **not** add alternatives from `"dependencies-one-of"` unless they are also direct `"dependencies"`.

Example: if `components/web-angular/src/app/modules/tm-user/thonnas-package.json` contains:

```json
"dependencies": {
  "@thonnas/tm-notification": "^0.1.0"
}
```

then keep `tm-user` and `tm-notification` wiring, and remove unrelated `tm-*` wiring such as `tm-error-reporting`, `tm-feature-flags`, `tm-mqtt`, and `tm-user-count`.

## Wiring extraction invariant (critical)

For every component wiring file, the extracted target must contain a **clean component file with only the keep-set wiring**:

1. Start with the **repository component file** from the current workspace. This file includes the target module plus any other local component changes.
2. Produce a **filtered repository file** by removing every unrelated `tm-*` module import, registration, route, provider, test setup, and direct reference while preserving:
   - the target module
   - direct module dependencies from the keep set
   - non-`tm-*` component code
3. Produce a **keep-set-removed version** of that filtered repository file by removing only the target module and direct dependency module references.
4. Diff **keep-set-removed filtered file → filtered repository file**. This patch is the target/dependency wiring delta.
5. Apply that patch to the **clean published/component baseline** from the registry package, then write the patched result to **`--to/components/<component>/<relativePath>`**.

Never write the keep-set-removed file directly to the extraction target. Never write the raw current workspace file to the extraction target. Never substitute the current monorepo component as the clean baseline; doing so copies unrelated local modules and workspace changes into the extracted module package.

**Exact matching:** treat module names as bounded identifiers or path segments. `tm-user` must not match `tm-user-count`; `@thonnas/tm-user` must not match `@thonnas/tm-user-count`.

## Prerequisites (agent must confirm)

| Requirement | Why |
|-------------|-----|
| **Monorepo root** as cwd | Discovery expects `components/` under cwd. |
| **Module name** `tm-<name>` | CLI validates prefix. |
| **`--to` directory** | If it exists, **git working tree must be clean**. Prefer empty repo or clean clone. |
| **Target parent exists** | CLI errors if parent of `--to` is missing. |
| **Component packages published** (when wiring files exist) | Baseline fetch still runs for inline; the target wiring must be registry baseline plus only this module's delta. |
| **Original module metadata readable** | Direct dependencies in module `thonnas-package.json` define which extra `tm-*` references are allowed to remain. |
| **`--ai-provider inline`** | **Default for this command** so prompts land under `.thonnas/tmp/module-extract-inline/` and you complete wiring in chat. User may override with a live provider (`ollama`, `mock`, …) only if they want the CLI to call an LLM synchronously. |

## Usage shape

```
/module-extract
```

The user’s message should supply (ask if missing):

- **`<moduleName>`** — e.g. `tm-user` or `contracts` (canonical package name may be `@thonnas/contracts`)
- **`--to`** — Path to the **module git repo**
- Optional: override **`--ai-provider`** if not using inline (must still satisfy wiring when not inline)
- Optional: **`--json`** for machine-readable paths (`inline_tasks_path`, etc.)
- **`--yes`** / **`-y`** — Use for non-interactive runs

## Step 1 — Invoke CLI (default: inline)

1. **Confirm cwd** is the Thonnas **workspace root** (directory containing `components/`).
2. **Resolve `thonnas` binary** — Prefer `thonnas` on `PATH`; else the project’s documented invocation (e.g. `node` / `npx` against `cli-node-thonnas-cli`).
3. **Run** (default pattern for this command):

   ```bash
   thonnas module extract <moduleName> --to <path-to-module-repo> --yes --ai-provider inline [--json]
   ```

4. **Capture** stdout and stderr. From output, record the **absolute path** printed after **NEXT STEPS** to `TASKS.md`, **or** parse JSON `data.inline_tasks_path` / `data.inline_prompts_dir` if `--json` was used.
5. If `inline_wiring_deferred` is **0** (or no NEXT STEPS / no inline fields), there were **no** deferred component wiring files — skip Step 2 (tasks) and still run **both verification passes** (Pass B will largely confirm “no deferred wiring”).

## Step 2 — Compute keep set and execute CLI-emitted tasks (host AI)

**Goal:** Complete every item in **`{target}/.thonnas/tmp/module-extract-inline/TASKS.md`** using this chat session (or explicitly hand off with paths copied for the user).

1. **Compute keep set** from the current workspace before editing target wiring:
   - Start with `<moduleName>`.
   - For each discovered module implementation at `components/<component>/<module_path>/<moduleName>/thonnas-package.json`, read root-level `"dependencies"` and collect only `@thonnas/tm-*` package names.
   - Convert dependency package names to folder names (`@thonnas/tm-notification` → `tm-notification`).
   - Record the keep set in the session summary.
2. **Open** `TASKS.md` at the path the CLI printed (under the **`--to`** repo).
3. For **each** unchecked row, open the linked file under **`prompts/`** in the same directory tree.
4. For each prompt, **perform the work in chat** using the wiring extraction invariant above:
   - Use the prompt's **Current workspace wiring** as the original repository component file.
   - Create a temporary **filtered repository file** that removes all unrelated `tm-*` references and keeps only the keep set.
   - Create a temporary **keep-set-removed file** by removing only keep-set module references from the filtered repository file.
   - Generate the patch from **keep-set-removed → filtered repository file**.
   - Apply that patch to the prompt's **Registry baseline**.
   - Write the patched baseline result to **`--to/components/<component>/<relativePath>`** (create parent dirs if needed).
   - The written file should contain the clean baseline plus only keep-set imports/registrations/routes/providers/references. It should not contain unrelated modules merely because they exist in the current workspace.
   - If the prompt states the registry baseline file was missing, generate/apply a **create-file** result from an empty baseline using the **filtered repository file**, not the raw workspace file. Preserve the prompt’s manual-review warning in the session summary.
5. **Before writing**, sanity-check the result against the invariant:
   - If the output lacks expected `<moduleName>` wiring, it is wrong.
   - If the output includes direct dependency wiring that is required by the target module but was removed, it is wrong.
   - If the output includes any `tm-*` module outside the keep set, it is wrong.
   - If `tm-user` extraction includes `tm-user-count` only because of substring matching, it is wrong.
6. **Update** `TASKS.md` checkboxes to `- [x]` for completed items (or keep a short note in the session if the repo must stay untouched—prefer completing files under the **`--to`** repo).
7. If a prompt is blocked (registry mismatch, ambiguous symbols, line-based filtering would create invalid syntax), record it in **`{target}/BLOCKED_FILTERING.md`** and continue with the rest. This is a temporary work queue for Step 5, not an acceptable final state.

## Step 3 — Verification pass A (immediately after CLI, before or after Step 2)

Run **without** assuming wiring files exist under `components/` when inline deferred wiring:

1. **Layout** — Under the `--to` repo: `components/<component>/.../<module_path>/<moduleName>/`, root `thonnas-package.json` (`thonnas.package_type === "module"`), `component-compatibility.json`.
2. **Inline bundle** — If deferred wiring: `.thonnas/tmp/module-extract-inline/TASKS.md` and `prompts/` exist; count matches `inline_wiring_deferred` when JSON was used.
3. **Git** — `git status` in the `--to` repo: note new/untracked files; flag unexpected dirtiness.
4. **Wiring gap list** — Enumerate component paths **missing** from target vs TASKS (expected before Step 2 completes).
5. **Symlinks** — If dev-linked components, discovery paths remain plausible.

## Step 4 — Verification pass B (after Step 2 task execution)

Re-verify **as if** extract had used a live provider:

1. **Wiring files** — For every path that appeared in `TASKS.md`, confirm the file exists under **`--to` repo `/components/...`** and represents **registry baseline + only keep-set wiring**. The target file should include `<moduleName>` wiring where that is the module's integration point, and should include direct dependency wiring only when that dependency is in the keep set. It must not include unrelated workspace-only modules or changes. For missing-baseline create-file prompts, explicitly list the created path as **manual-review required** rather than failing verification solely because the baseline was absent.
2. **Layout + metadata** — Re-check `thonnas-package.json`, `component-compatibility.json`, and module trees (unchanged from A unless you edited metadata).
3. **Disallowed module scan** — Search target wiring files for `tm-*` references. Every discovered `tm-*` reference must be in the keep set. Treat bounded names exactly: `tm-user-count` is not allowed for `tm-user` unless explicitly in the keep set.
4. **Dependency preservation** — Confirm root extracted `thonnas-package.json` and copied module-local `thonnas-package.json` files preserve direct module `"dependencies"` from the source module metadata. Do not drop `@thonnas/tm-*` direct dependencies.
5. **Git** — `git status` again; staged vs unstaged should match what the user expects.
6. **Blocked filtering state** — If **`BLOCKED_FILTERING.md`** exists, it must say all previously blocked files were repaired, or it must list unrepaired files with reasons and Pass B must be treated as failed.
7. **Consistency** — No orphan prompt-only state: either TASKS all `[x]` or remaining items explicitly listed with reasons.
8. If anything fails Pass B, **fix or re-run** (`thonnas module extract` with a live provider, or repair files in the `--to` repo) before recommending **`thonnas module build`**.

## Step 5 — Repair blocked filtering cases

If any prompt task was blocked because automated keep-set filtering produced invalid syntax or ambiguous output, repair it manually before cleanup. The goal is a standalone publishable module repo, not just a syntactically valid copy.

1. **Open** **`{target}/BLOCKED_FILTERING.md`** if present and treat each listed path as required work.
2. For each blocked file, read the prompt, the repository source file, any existing target file, and the registry baseline when available.
3. Reconstruct a valid target file by hand using the same invariant as Step 2:
   - preserve only the target module and direct dependency modules in the keep set
   - remove unrelated `tm-*` imports, providers, routes, components, mocks, tests, config mappings, and direct references
   - preserve non-`tm-*` component behavior needed for the component to compile
   - prefer a no-op contract implementation when a concrete adapter belongs to a module outside the keep set
4. Do **not** raw-copy the workspace file. If the source file mixes keep-set and unrelated modules, rewrite the smallest valid file that expresses the keep-set integration cleanly.
5. After each repair, run a local syntax/structure sanity check appropriate to the file type. At minimum, scan repaired files for balanced delimiters and exact bounded `tm-*` references.
6. Run the target disallowed-module scan again. Every `tm-*` reference outside module-owned directories must be in the keep set; exact matches only.
7. Update **`BLOCKED_FILTERING.md`** to say the blocked cases were repaired, or leave only the unrepaired paths with concrete reasons. Update any extraction summary counts so blocked files are not silently hidden.
8. Re-run **Verification pass B** after repairs. Pass B cannot succeed while unresolved blocked filtering cases remain.

## Step 6 — Cleanup and handoff

1. After Pass B succeeds, move any manual-review notes outside `.thonnas` (for example, `MANUAL_REVIEW.md` at target root), then remove **`{target}/.thonnas/tmp/module-extract-inline/`** and the empty parent `.thonnas` directory unless the user explicitly asks to keep the prompt audit trail.
2. Recommend **`thonnas module build`** from the **`--to`** repo root once Pass B succeeds.
3. Remove only **scratch dirs outside** the `--to` repo that the user created; CLI cleans its own OS temp extract dir.

## Failure playbook

| Symptom | Likely cause | Action |
|---------|----------------|--------|
| `Target module repo must have a clean git working tree` | Dirty `--to` repo | Commit/stash/reset or new directory |
| `Module not found in any component` | Wrong name or `module_path` | Check each component `thonnas-package.json` |
| Registry fetch error for component package | Component package unreachable/unpublished | Publish the component or fix registry config |
| Wrong registry host (for example `registry.thonnas.io` instead of beta marketplace) | CLI fallback or env/config not loaded | Set `CLI_NODE_THONNAS_CLI_REGISTRY_URL` / project preferences to the expected marketplace and re-run; do not replace the clean baseline with the monorepo component |
| Baseline file missing inside reachable component package | Package is patch-based, stale, or workspace has newer wiring | Do **not** halt; create an inline task/prompt using an empty baseline so the output is a create-file patch marked for manual review |
| Target wiring file lacks `<moduleName>` imports/registrations | Module-removed intermediate was written directly | Recompute patch from module-removed repository file → original repository file, apply it to the registry baseline, and overwrite target file |
| Target wiring file contains unrelated workspace modules | Raw workspace file was copied, or cleanup removed only `<moduleName>` instead of unrelated `tm-*` modules | Recompute keep set; filter workspace file to keep only target/dependency modules; apply keep-set patch to registry baseline |
| `BLOCKED_FILTERING.md` still lists unresolved files | Automated filtering could not safely rewrite mixed wiring | Manually repair each listed file into a standalone publishable keep-set version, then rerun Pass B |
| `tm-user` extraction includes `tm-user-count` files | Substring matching treated `tm-user-count` as `tm-user` | Treat module names as exact bounded tokens/path segments; remove false-positive tasks/outputs |
| Direct dependency wiring disappeared | Dependency keep set was not computed from source module `"dependencies"` | Re-read source module `thonnas-package.json`, add `@thonnas/tm-*` dependencies to keep set, and recompute wiring |
| Target module metadata lost dependencies | CLI or host overwrote copied module `thonnas-package.json` with synthetic metadata | Restore direct `"dependencies"` from source module metadata in root and module-local package files |
| NEXT STEPS missing but wiring exists | Wrong CLI version | Upgrade `thonnas-cli` to a build with `inline` provider |
| Pass B fails after tasks | Bad patch / wrong path | Re-read prompt, re-apply or re-run extract with live `--ai-provider` |

## Branch and safety

- Follow **git branch protection** on this monorepo (`main`/`dev`). Edits for wiring belong under the **`--to`** repo unless the user asks otherwise.
- **Read-only** on monorepo is always fine.

## Skills / tooling

- Report **`tm-doc-sync`** only if this session also writes a structured doc-sync artifact per project rules; otherwise omit.
