---
description: >-
  Run thonnas component build (inline AI), pack, then publish — workspace root;
  name/path from the invoking prompt
---
# /component-build-publish — Component build → pack → publish (inline AI)

Run the Thonnas CLI pipeline **`component build`** (with **`--ai-provider inline`**), **`component pack`**, then **`publish`** using the `.tgz` path produced by pack.

## CLI reference (source of truth)

Implementation lives in the Thonnas CLI (installed `@thonnas/cli`): `component build`, `component pack`, top-level `publish`. If flags or JSON shapes differ from your install, follow **`thonnas component build --help`**, **`thonnas component pack --help`**, **`thonnas publish --help`**.

## Prerequisites (agent must confirm)

| Requirement | Why |
|-------------|-----|
| **Workspace root** as cwd | Paths resolve from the directory that contains **`components/`**. |
| **`thonnas` on PATH** | Same as other Thonnas workflows. |
| **Registry auth** | `thonnas publish` targets the marketplace; ensure login/config per your environment. |
| **Argument from the user message** | See **Target resolution** below. |

## Target resolution (`<component>` from the prompt)

From the **same chat message** that invokes this command, take the component **key** or path:

- If the user gave **`components/<key>/...`**, use it as-is (normalized absolute path is fine).
- If the user gave **only `<key>`** (e.g. `api-nest`), resolve to **`components/<key>`** relative to workspace root.

Examples:

- User: "`/component-build-publish api-nest`" → `COMPONENT_PATH=components/api-nest`
- User: "`/component-build-publish components/api-nest`" → use that path

## Steps (execute in order)

**Working directory:** workspace root (`components/` visible).

1. **Build** (inline AI — defers module-removal prompts when applicable):

```bash
thonnas component build "$COMPONENT_PATH" --yes --ai-provider inline --json
```

2. **Inline deferral** — If stdout/JSON indicates **`inline_module_removal_deferred`** (or logs point to **`<component>/.thonnas/tmp/component-build-inline/TASKS.md`**), **stop the automated pipeline**: complete every row in that `TASKS.md` (and linked prompts), then **re-run step 1** until deferral is cleared or you intentionally proceed knowing dist may not match final wiring.

3. **Pack** (no AI):

```bash
thonnas component pack "$COMPONENT_PATH" --yes --json
```

4. **Publish** — Pass the **tarball path** from pack output:

   - Prefer parsing **`--json`** success payload: use the field that contains the absolute tarball path (commonly under a `data` object as `tarball`).
   - If not using JSON, use the **`Tarball:`** line printed by the CLI.

```bash
thonnas publish "$TARBALL_PATH" --yes
```

Optional non-interactive registry override (when supported):

```bash
thonnas publish "$TARBALL_PATH" --yes --registry "<marketplace-base-url>"
```

## Notes

- **Pack** requires an existing **`dist/`** layout under the component after a successful **build** (CLI error message will say to run build first).
- **`--yes`** avoids confirmation prompts on commands that support it; keep **`--json`** on build/pack when you need machine-readable paths for publish.
- Do **not** modify unrelated components; scope is **`$COMPONENT_PATH`** only.

## Previous-release baseline

The build finds the previous release itself: the highest git release tag below the version being built is snapshotted
under `.thonnas/tmp/prev-baseline/` and removed after a successful build. No `-prev` checkout or `git worktree add` is
needed. A first release, or a clone without tags, exits with code **3**: use `--no-update-set` (first release) or
`git fetch --tags`. Choose a baseline explicitly with `--prev-ref <version|ref>`; `--prev-version <path>` still works.

## Failure playbook

| Symptom | Action |
|---------|--------|
| Not in workspace / missing `components/` | `cd` to monorepo root. |
| Wrong component path | Re-resolve key → `components/<key>`. |
| Inline TASKS emitted | Complete prompts; re-run **build** before **pack**. |
| Pack cannot find `dist/` | Re-run **build** successfully. |
| Publish auth/registry errors | Run login / check registry URL and preferences. |
| Build exits 3 (baseline unresolved) | First release: `--no-update-set`. Clone missing tags: `git fetch --tags`. Or pick one with `--prev-ref <version-or-ref>`. |
