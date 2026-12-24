---
description: >-
  Run thonnas lib build, pack, then publish — publisher repo; lib path from the
  invoking prompt
---
# /lib-build-publish — Lib build → pack → publish

Run **`thonnas lib build`**, **`thonnas lib pack`**, then **`thonnas publish`** using the `.tgz` path from pack.

Marketplace publisher layout: installable root is **`lib/`** (not `components/<key>/`). Git-root `thonnas-package.json` with `package_type: lib` is legacy; prefer `lib/thonnas-package.json`.

## CLI reference

`thonnas lib build --help`, `thonnas lib pack --help`, `thonnas publish --help`.

## Prerequisites

| Requirement | Why |
|-------------|-----|
| Publisher repo as cwd | `lib/` (or the path the user named) is the package |
| `thonnas` on PATH | Same as other publisher workflows |
| Registry auth | `thonnas login` or `THONNAS_REGISTRY_AUTH_TOKEN` / `.thonnas/.thonnasrc` |

## Target resolution

From the invoking message:

- Path `lib` or `lib/` → `LIB_PATH=lib`
- Otherwise use the given directory that contains `thonnas-package.json`

Default if omitted: `lib`.

## Steps

**Working directory:** publisher git root.

1. **Build**

```bash
thonnas lib build "$LIB_PATH"
```

2. **Pack**

```bash
thonnas lib pack "$LIB_PATH" --json
```

3. **Publish** — use pack JSON `tarball` (or the `Tarball:` line):

```bash
thonnas publish "$TARBALL_PATH" --yes
```

Optional:

```bash
thonnas publish "$TARBALL_PATH" --yes --registry "${THONNAS_REGISTRY_URL}"
```

CI on a package clone does not require CLI workspace mode when registry URL and `THONNAS_REGISTRY_AUTH_TOKEN` are set.

## Previous-release baseline

The build finds the previous release itself: the highest git release tag below the version being built is snapshotted
under `.thonnas/tmp/prev-baseline/` and removed after a successful build. No `-prev` checkout or `git worktree add` is
needed. A first release, or a clone without tags, exits with code **3**: use `--no-update-set` (first release) or
`git fetch --tags`. Choose a baseline explicitly with `--prev-ref <version|ref>`; `--prev-version <path>` still works.
Outside a git repository the default also exits 3; `--no-update-set` and `--prev-version <path>` still work.

## Failure playbook

| Symptom | Action |
|---------|--------|
| Not a lib package | `thonnas.package_type` must be `lib` in `$LIB_PATH/thonnas-package.json` |
| Pack cannot find dist | Re-run **build** |
| Publish auth | `thonnas login` or set token env / `.thonnasrc` |
| Build exits 3 (baseline unresolved) | First release: `--no-update-set`. Clone missing tags: `git fetch --tags`. Or pick one with `--prev-ref <version-or-ref>`. |
