---
description: >-
  Run thonnas module build (inline AI), validate patches on registry baselines,
  pack, then publish — module repo root; tm- name/path from the invoking prompt
---
# /module-build-publish — Module build → validate → pack → publish (inline AI)

Run the Thonnas CLI pipeline **`module build`** (with **`--ai-provider inline`**), **validate every modify patch against registry component baselines**, **`module pack`**, then **`publish`** using the `.tgz` path produced by pack.

## CLI reference (source of truth)

Implementation lives in the Thonnas CLI (installed `@thonnas/cli`): `module build`, `module pack`, top-level `publish`. If flags or JSON shapes differ from your install, follow **`thonnas module build --help`**, **`thonnas module pack --help`**, **`thonnas publish --help`**.

## Prerequisites (agent must confirm)

| Requirement | Why |
|-------------|-----|
| **Module repo root** as cwd | `module build` enforces a **clean git working tree** at this directory and expects **`components/`** + root **`thonnas-package.json`** (extracted module repo layout). |
| **Module name `tm-*`** | CLI validates the **`tm-`** prefix on the basename of the argument. |
| **`thonnas` on PATH** | Same as other Thonnas workflows; baseline validation runs **`thonnas install --ai-skip`**. |
| **Pinned component versions** | Root **`thonnas-package.json`** must pin each wiring target in **`optionalDependencies`** or **`dependencies`** (e.g. `"@thonnas/api-nest": "0.1.0"`). Validation installs those exact versions. |
| **Registry auth / network** | Baseline fetch uses the same registry as consumers. |
| **Registry auth (publish)** | `thonnas publish` targets the marketplace; ensure login/config per your environment. |
| **Argument from the user message** | See **Target resolution** below. |

## Target resolution (`<module>` from the prompt)

From the **same chat message** that invokes this command, take the module **name** or path:

- Basename must start with **`tm-`** (e.g. `tm-health`).
- If the user gave a **relative path** ending in **`tm-*`**, pass it as **`moduleNameOrPath`**.
- If the user gave **only `tm-...`**, pass that string as the CLI argument (CLI uses `path.basename`).

Examples:

- User: "`/module-build-publish tm-health`" → `MODULE_REF=tm-health`
- User: "`/module-build-publish components/tm-health`" → `MODULE_REF=components/tm-health` (if that matches your repo layout)

**Important:** Run steps 1–4 with **`cd`** set to the **module repository root**, not the monorepo that originally hosted the inline module.

## Steps (execute in order)

**Working directory:** module repo root (clean git).

### Optional: tracked wiring patches before build

If the module repo keeps deterministic wiring under **`wiring-results/`**, copy them into the inline build cache **before** step 1 (see module repo README). Those same files should match what ends up in **`dist/.../patches/initial/`**.

```bash
mkdir -p .thonnas/tmp/module-build-inline/results
cp wiring-results/*.patch .thonnas/tmp/module-build-inline/results/
```

### 1. Build (inline AI — may defer wiring extraction to prompts)

```bash
thonnas module build "$MODULE_REF" --yes --ai-provider inline --json
```

### 2. Inline deferral

If output references **`.thonnas/tmp/module-build-inline/TASKS.md`** (or JSON indicates deferred wiring work), **stop the automated pipeline**: complete every task/prompt, then **re-run step 1** until you accept the dist state.

Resolve **`DIST_DIR`** from build JSON (package directory under `dist/@thonnas/`, e.g. `dist/@thonnas/tm-metrics-signoz-0.1.0`). If JSON omits it, discover:

```bash
DIST_DIR="$(find dist/@thonnas -maxdepth 1 -type d -name 'tm-*' | head -1)"
```

### 3. Validate patches against registry baselines (**mandatory before pack**)

**Do not pack or publish** until this step passes. This is the gate that prevents **`requires_ai`** on consumer installs when **`--ai-skip`** is used.

`module build` can succeed while shipping patches that never matched the **published** component tree (wrong hunk line counts, encoding corruption, or diffs taken from an already-wired `components/<component>/` copy instead of registry `@thonnas/<component>@<version>`).

Run the SDK helper (after `thonnas ai sync` installs `@thonnas/sdk-thonnas`, or from a checkout of **`thonnas-libs/sdk-thonnas`**):

```bash
SDK_ROOT="${SDK_THONNAS_ROOT:-.thonnas/libs/sdk-thonnas}"
# Fallback when developing the lib: SDK_ROOT="../thonnas-libs/sdk-thonnas/lib"
bash "${SDK_ROOT}/scripts/validate-module-dist-patches.sh" "$DIST_DIR" "$(pwd)"
```

What it does:

1. Reads **`$DIST_DIR/patches/manifest.json`**.
2. For each patch with **`operation: "modify"`**, resolves **`@thonnas/<component>@<version>`** from the module root **`thonnas-package.json`**.
3. Creates a **temporary git workspace**, runs **`thonnas init`** + **`thonnas install --yes --ai-skip`** for each referenced component at the pinned version.
4. Runs **`git apply --check`** for every modify patch from the **consumer project root** (same layout as **`thonnas install`**).

**Pass criteria:** exit code **0** and every modify patch logs **`OK`**. Any failure means fix **`wiring-results/`** or inline build output, re-run **build**, then **re-validate**.

**Manual spot-check** (when debugging a single wiring file):

```bash
# From a fresh api-nest@0.1.0 install tree (project root)
git apply --check "$DIST_DIR/patches/initial/<patch-file>.patch"
```

Common fix patterns:

| Symptom | Fix |
|---------|-----|
| Hunk line count mismatch | Regenerate patch from **registry baseline** bytes (include trailing blank lines). |
| UTF-8 context mismatch | Regenerate patch with Node/`git diff`; do not hand-edit em dashes through lossy encodings. |
| CRLF patch / LF baseline | Save patches with **LF** line endings only (`sed 's/\r$//'` before pack). |
| Patch paths wrong | Manifest **`target_path`** must match install layout (`components/<component>/...`). |

### 4. Pack (no AI)

```bash
thonnas module pack "$MODULE_REF" --yes --json
```

If artifacts live outside the default layout, use CLI-supported overrides (e.g. **`--dist-dir`** on pack) per `--help`.

### 5. Publish

Pass the **tarball path** from pack:

- Prefer parsing **`--json`** success payload: field holding the absolute **`tarball`** path.
- Otherwise use the printed **`Tarball:`** line.

```bash
thonnas publish "$TARBALL_PATH" --yes
```

Optional:

```bash
thonnas publish "$TARBALL_PATH" --yes --registry "<marketplace-base-url>"
```

## Notes

- **`module build`** fails on a **dirty** git tree in the module repo — commit or stash before running.
- **Validation is not optional** — skipping step 3 recreates the class of bug where **`thonnas install --ai-skip`** fails with **`requires_ai`** on wiring files that only worked with AI merge.
- Top-level **`thonnas publish`** is documented as **workspace mode** in some CLI versions; if publish rejects cwd, run it from the **same workspace root** you use for marketplace commands while still passing the **absolute path** to the tarball from pack.
- **`--yes`** avoids confirmation prompts where supported; keep **`--json`** on build/pack when chaining to publish.

## Previous-release baseline

The build finds the previous release itself: the highest git release tag below the version being built is snapshotted
under `.thonnas/tmp/prev-baseline/` and removed after a successful build. No `-prev` checkout or `git worktree add` is
needed. A first release, or a clone without tags, exits with code **3**: use `--no-update-set` (first release) or
`git fetch --tags`. Choose a baseline explicitly with `--prev-ref <version|ref>`; `--prev-version <path>` still works.

## Failure playbook

| Symptom | Action |
|---------|--------|
| “Module name must start with tm-” | Fix **`MODULE_REF`** basename. |
| Dirty git / not a git repo | `cd` to module repo root; clean working tree. |
| Wrong directory (monorepo vs module repo) | Switch cwd to extracted module repo. |
| Inline TASKS emitted | Finish prompts; re-run **build**. |
| **validate-module-dist-patches** fails | Regenerate wiring patches from registry baseline; check hunk spans and UTF-8; re-run **build** + **validate**. |
| “no pinned version for @thonnas/…” | Add exact version in **`optionalDependencies`** for each wired component. |
| Pack cannot find dist | Re-run **build**; use **`--dist-dir`** if layout is custom. |
| Publish errors | Registry URL, login, workspace cwd per CLI message. |
| Build exits 3 (baseline unresolved) | First release: `--no-update-set`. Clone missing tags: `git fetch --tags`. Or pick one with `--prev-ref <version-or-ref>`. |
