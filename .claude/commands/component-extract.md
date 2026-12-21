---
description: >-
  Extract a component with thonnas CLI (inline AI provider), run TASKS from CLI
  output, verify twice; standalone module-free publishable tree
---
# /component-extract — Component repo extraction (inline provider + TASKS + double verification)

Run **`thonnas component extract`** from the monorepo workspace with **`--ai-provider inline`** so the CLI copies and normalizes the component tree, **defers** intensive cleanup (module stripping, wiring edits, manifest fixes) to **`.thonnas/tmp/component-extract-inline/`** (`TASKS.md` + per-file prompts), then have **this session** execute those tasks and run **two verification passes** (post-CLI, post-tasks).

## CLI reference (source of truth)

Implementation lives in the Thonnas CLI repo:

- **Command:** `components/cli-node-thonnas-cli/src/commands/component/extract.ts`
- **Inline bundle:** same **`component/`** command directory — implementation that emits **`.thonnas/tmp/component-extract-inline/`**, `TASKS.md`, `prompts/*.md` (exact `.ts` filename follows the CLI release you run)

Workspace = **current working directory** (directory containing `components/`). Destination = **`--to`**. The Thonnas CLI uses **`--to`** for the extract destination; **do not assume `--target`** — if you are unsure, run `thonnas component extract --help` or inspect `components/cli-node-thonnas-cli/src/commands/component/extract.ts` for the current flag name.

If your CLI build prints different tmp paths or flags, **follow the CLI output and `--help`**; treat this document as the **intent** for inline + verification, not a substitute for `--help`.

## What `component extract` does with `--ai-provider inline` (expected behavior)

1. **Discovery and copy** — Same as the live-AI path for **component-owned files** that are not excluded by ignore rules: copy into **`--to`** (create missing parent directories as the CLI allows).
2. **Normalize metadata** — Rewrite **`thonnas-package.json`** (and related) for **standalone** use: drop monorepo-only paths and workspace assumptions where the CLI does so automatically.
3. **Defer “strip to installable component”** — For work that must be done carefully (removing **all** inline **`tm-*` module** trees and references, fixing imports/app wiring, pruning manifests): CLI writes **prompts** under `.thonnas/tmp/component-extract-inline/prompts/` and rows in **`TASKS.md`**; it **does not** necessarily finish every edit in `--to` until this session applies results.
   - **Missing source/baseline file policy:** if cleanup identifies a path that is not present in the copied component or expected baseline, do **not** treat that alone as a hard stop. Emit/execute a deferred task that creates the file from an empty baseline when that is the safest representation of the intended patch, and mark it **manual-review required** so false positives are caught during code review.
4. On success the CLI prints **NEXT STEPS** with the **absolute path** to `TASKS.md`, and with **`--json`** may include fields analogous to module extract (`inline_tasks_path`, `inline_prompts_dir`, `inline_*_deferred`).

## Prerequisites (agent must confirm)

| Requirement | Why |
|-------------|-----|
| **Monorepo root** as cwd | Discovery expects `components/` under cwd. |
| **Source component path** | Must exist under cwd. User may give the **component key** (from `thonnas.key`) or a path like **`components/<key>`** — resolve to a directory that contains a root **`thonnas-package.json`** with **`thonnas.package_type === "component"`**. |
| **`--to` directory** | Must be the **normalized** destination (see **Target path (`--to`) resolution** below). **Never** pass only a workspace root when the intent is to land under `components/{key}/`. **Existing tree:** **git working tree should be clean** before overwriting or merging; if the user is **re-applying** extract, treat merges deliberately (see below). |
| **`--ai-provider inline`** | **Default for this command** so prompts land under `.thonnas/tmp/component-extract-inline/` and you finish stripping in chat. User may override with a live provider only if they want the CLI to call an LLM synchronously. |

## Target path (`--to`) resolution (REQUIRED before `thonnas component extract`)

When the user says e.g. **`/component-extract pm-thonnas to ../thonnas-core-components`**, they usually want the component copied **into** that repo’s Thonnas layout as **`../thonnas-core-components/components/pm-thonnas`**, not into the **root** of `../thonnas-core-components`.

### 1) Read the source component key

From the resolved source directory (e.g. `components/pm-thonnas` or the path the user gave), read **`thonnas-package.json`** → **`thonnas.key`**. If missing, use the **basename** of the component folder (must match Thonnas component folder naming). Call this **`{key}`** (e.g. `pm-thonnas`).

### 2) Classify the user’s target path

Let **`T`** be the user’s target path **resolved relative to the monorepo workspace root** (then normalize, e.g. absolute path).

**Form A — Thonnas workspace (project) root**

- **`T/components`** exists and is a directory (typical multi-component Thonnas workspace).
- **Normalized `--to`:** `T/components/{key}`  
- Example: `T = ../thonnas-core-components` → **`--to`** `../thonnas-core-components/components/pm-thonnas` (or absolute equivalent).
- If **`T` exists** but **`T/components`** does not: **STOP** — ask whether to create **`T/components`** and **`T/components/{key}`** (confirm before any `mkdir`).
- If **`T` does not exist:** you cannot verify **`T/components`** yet; **STOP** per §3 and ask whether to create **`T`**, **`T/components`**, and **`T/components/{key}`** as needed (confirm before any `mkdir`).

**Form B — Full component path**

- **`basename(T) === {key}`** and **`basename(dirname(T)) === "components"`**.
- **Normalized `--to`:** `T` (use as-is after normalization).

If **`T`** is **`components`** (user points at the `components` directory itself), **Normalized `--to`:** `T/{key}`.

If classification is ambiguous (e.g. `T` exists but has no `components/` and basename is not `components`), **stop** and ask the user whether **`T`** is a workspace root (you will create `components/{key}` under it) or a literal `--to` directory — do not guess.

### 3) Existence and creation — STOP unless confirmed

1. Compute **`TO = normalized --to`** (per Form A/B above).
2. **`fs`/shell:** if **`TO` does not exist** (and parent chain matters for what you will create):  
   - **STOP.** Do **not** run `thonnas component extract` yet.  
   - State clearly: *"Extract destination does not exist: …"*  
   - List what you would create (e.g. `mkdir -p` on **`TO`** or on **`.../components/{key}`**).  
   - **Ask the user to confirm** that those directories should be created.  
   - **Proceed only after explicit confirmation** (e.g. yes / proceed). If the user declines, stop.
3. If **`TO` exists** but is a file, or permissions are wrong, stop and report.

Parent directories: follow the same rule — if creating **`TO`** requires creating intermediate dirs, include that in the confirmation message.

### 4) Invoke the CLI with the normalized path

Pass **`--to "$TO"`** (the normalized value from §2–3), never the raw workspace root alone when Form A applies.

**Wrong (Form A intent):**

```bash
thonnas component extract components/pm-thonnas --to ../thonnas-core-components ...
```

**Right:**

```bash
thonnas component extract components/pm-thonnas --to ../thonnas-core-components/components/pm-thonnas ...
```

## Usage shape

```
/component-extract
```

The user’s message should supply (ask if missing):

- **`<componentName>`** or **`<componentPath>`** — component key or `components/<key>` path; must map to a folder with root **`thonnas-package.json`**
- **`--to` (user may say “target”)** — After **Target path (`--to`) resolution** above: typically **`{workspaceRoot}/components/{key}`**, not the workspace root alone. Confirm creation if the path is missing.
- Optional: **`--ai-provider`** override
- Optional: **`--json`** for machine-readable paths
- **`--yes`** / **`-y`** — Use for non-interactive runs

### Resolved invocation (default: inline)

```bash
thonnas component extract <componentPath> --to <normalized-destination-from-target-resolution> --yes --ai-provider inline [--json]
```

Examples (placeholders only):

```bash
# User asked to extract into another Thonnas workspace root → normalize to components/<key>
thonnas component extract components/<component-key> --to /path/to/other-workspace/components/<component-key> --yes --ai-provider inline --json

# User already gave the full component path → use as --to
thonnas component extract components/<component-key> --to /path/to/other-workspace/components/<component-key> --yes --ai-provider inline --json
```

## Discovery from `thonnas-package.json` (required before assumptions)

Do **not** assume fixed folders such as `src/modules/` or a particular framework layout. For the **source** component and again under **`--to`** after extract:

1. **Read** the component-root **`thonnas-package.json`** and the **`thonnas`** object.
2. **`module_path`** — Relative directory where inline **`tm-*`** modules live for this component (e.g. `src/modules/`, `internal/modules/`). Treat **`{componentRoot}/{module_path}`** as the tree to strip of inline module packages when standalone rules say modules must not ship in-repo. Resolve paths relative to the component root **only** after confirming JSON shape matches your CLI/schema version.
3. **`wiring_file`** — Primary wiring entrypoint (string). If your schema or CLI adds **`wiring_files`** (array), treat **every** listed path the same way: they must not register or import removed inline modules after cleanup.
4. **Secondary wiring** — Strategy-specific files (e.g. `*.wiring.*`), adapters, barrels, tests, and CLI TASKS/prompts may name additional files; reconcile them with **`module_path`** and **`wiring_file`(s)** so nothing still references paths under deleted inline modules.

If **`module_path`** or **`wiring_file`** is missing, **stop** and resolve from CLI `--help`, registry docs, or the user — do not invent paths.

## Critical instructions for the AI (non-negotiable)

The goal is a **clean, module-free, publishable** component tree suitable for **`thonnas` install/publish** workflows — **not** a partial copy of the monorepo.

1. **Remove all inline module artifacts and references**  
   - Under **`--to`**, delete inline **`tm-*`** package directories beneath the **`module_path`** from **`thonnas-package.json`** (and nested subtrees if your layout nests modules — still anchored from declared **`module_path`**). Do not ship other teams’ inline module sources unless the product explicitly requires it.  
   - **Adjust every wiring surface** so nothing imports, registers, or re-exports deleted module code — start from **`wiring_file`** / **`wiring_files`**, then include any **`*.wiring.*`** (language-agnostic glob), adapters, dynamic `import()`, barrels, framework DI/bootstrap, test harness wiring, CLI/bootstrap shims, and **`thonnas-package.json` / strategy sidecars** that reference module paths or **`tm-*`** package names. Remove dead providers and tokens tied to stripped modules.  
   - Remove **`thonnas-package.json`** module lists, path mappings, or workspace-only **`thonnas.*`** fields that point at monorepo-only modules.  
   - Replace with **published `@thonnas/...` dependencies** or documented **peer** expectations **only** where the standalone component truly needs them — default stance: **no stray `tm-*`** directories under **`module_path`** in the extracted tree.

2. **Respect ignore semantics — do not resurrect junk**  
   - The CLI should **not copy** files matched by **`.gitignore`** (and any CLI-specific exclude lists).  
   - When applying TASKS or hand-fixing: **never** copy or commit **`node_modules/`**, **`dist/`**, build caches, secrets, `generated/` secrets, editor artifacts, or paths ignored in the **source** component.  
   - If something ignored is **required** for build (e.g. generated stubs), **regenerate** via documented scripts in the standalone repo — do not bulk-copy from monorepo `node_modules`.

3. **Fresh target vs existing target**  
   - **No tree yet:** After CLI + TASKS, **`--to`** should look like a **minimal standalone repo** (correct `thonnas-package.json`, no monorepo-relative paths that break consumers).  
   - **Existing tree:** Prefer **surgical** updates: align with CLI output, complete any deferred TASKS, and **do not** leave duplicate or obsolete module wiring from an older extract.

4. **Do not modify the monorepo source** unless the user explicitly asks — component extract is **destination-focused**.

## Step 1 — Invoke CLI (default: inline)

1. **Confirm cwd** is the Thonnas **workspace root**.
2. **Resolve `thonnas`** — Prefer `PATH`; else project-documented `node` / `npx` invocation.
3. **Run** the command with **`--ai-provider inline`** and **`--yes`**.
4. **Capture** stdout/stderr; record **absolute** path to **`TASKS.md`** from NEXT STEPS or JSON.
5. If there are **no** deferred inline tasks, still run **both verification passes** (Pass B confirms “nothing deferred” + tree health).

## Step 2 — Execute the CLI-emitted task file (host AI)

1. Open **`{to}/.thonnas/tmp/component-extract-inline/TASKS.md`** (exact dirname per CLI output if different).
2. For each row, open the linked **`prompts/*.md`** file.
3. Apply each prompt in chat: produce patches consistent with **standalone** semantics (module-free, installable). Write files under **`--to`** only (paths as specified in each prompt).
   - If a prompt says the source/baseline file was missing, apply it as a **create-file** patch from an empty baseline and carry forward the manual-review note.
4. Mark **`TASKS.md`** checkboxes complete as you go.
5. On blockers, document and continue; do not claim success for blocked items.

## Step 3 — Verification pass A (immediately after CLI, before or after Step 2)

1. **Layout** — Under **`--to`**: root **`thonnas-package.json`** present; **`thonnas.package_type`** identifies a **component** (not a module-only package). Re-read **`module_path`** and **`wiring_file`(s)** from this file for subsequent checks.
2. **Inline bundle** — If deferred work exists: `.thonnas/tmp/component-extract-inline/TASKS.md` and `prompts/` present; counts consistent with JSON when used.
3. **Git** — `git status` in **`--to`** (when it is a git repo): note unexpected untracked ignored dirs (`node_modules` should **not** appear as new tracked files).
4. **Ignore hygiene** — Spot-check that obvious ignored paths were **not** added.
5. **Module residue** — Under resolved **`module_path`**, list any remaining **`tm-*`** directories; there should be **none** after Step 2 unless explicitly justified.

## Step 4 — Verification pass B (after Step 2)

1. **No module folders under `module_path`** — Confirm **`tm-*`** directories beneath the **`module_path`** from **`thonnas-package.json`** are gone unless the prompt explicitly required keeping a stub (rare).
2. **Wiring files and imports** — **`wiring_file`(s)** and all related wiring compile or resolve without deleted inline modules (imports removed or swapped to published packages per design). **Search** under **`--to`** for stale references: e.g. ripgrep for **`tm-`**, paths containing **`{module_path}`** segments that embed **`tm-`**, and path aliases that pointed at old module roots; **every hit** must be fixed, removed, or replaced with a legitimate published dependency — no dangling imports in wiring-only files.
3. **Manifests** — `thonnas-package.json` plus the component’s **ecosystem** lockfiles/manifests (e.g. `package.json`, `go.mod`, `pubspec.yaml` — whatever the component uses) — no monorepo-only relative paths that break **`thonnas install`** consumers.
4. **TASKS** — All `[x]` or remaining items listed with reasons.
5. Recommend **`thonnas component build`** (or project-documented build) from **`--to`** when Pass B succeeds.

## Step 5 — Cleanup and handoff

1. Keep **`.thonnas/tmp/component-extract-inline/`** until the user confirms prompts are obsolete (audit trail).
2. Do not delete the user’s unrelated work under **`--to`**.
3. Summarize: **what was stripped**, **what deps remain**, and **how to verify build/publish**.

## Failure playbook

| Symptom | Likely cause | Action |
|---------|----------------|--------|
| Dirty git / merge conflicts in `--to` | Prior work | Clean tree or extract to fresh dir |
| Component path not found | Wrong name | List `components/` and resolve |
| Ignored blobs in destination | Manual copy | Remove; rely on CLI + regenerate |
| Pass B finds `tm-*` under `module_path` | Incomplete TASKS | Re-run prompts or delete and fix imports |
| `rg` finds `tm-` / `module_path` imports in wiring | Wiring files not updated | Edit **`wiring_file`(s)**, adapters, `*.wiring.*`, tests |
| Missing file referenced by cleanup prompt | Baseline/input skew or newly introduced wiring | Do **not** halt solely for absence; create the file as a reviewable patch from an empty baseline and mark manual-review required |
| Build fails after strip | Missing published deps | Add `@thonnas/...` deps or narrow scope with user |

## Branch and safety

- Respect **git branch protection** on the **workspace** monorepo (`main`/`dev`). Edits for the extracted tree belong under **`--to`** unless the user asks otherwise.
- **Read-only** operations on the monorepo are always fine.

## Skills / tooling

- Report **`tm-doc-sync`** only if this session also writes a structured doc-sync artifact per project rules; otherwise omit.
