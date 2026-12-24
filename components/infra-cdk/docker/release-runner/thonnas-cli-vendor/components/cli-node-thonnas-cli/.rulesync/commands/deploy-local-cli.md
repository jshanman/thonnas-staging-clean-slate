---
description: >-
  Run CLI tests, build, version bump, sync docs version, optionally snapshot Docusaurus docs,
  build:dist/build:sea for beta or prod, replace the globally resolved thonnas executable with the
  fresh SEA artifact, verify with thonnas --version.
---

# /deploy-local-cli — build SEA for env and replace host `thonnas`

Use this when you want a **repeatable local pipeline**: test → compile → **bump version** → **sync docs CLI version** → optionally **snapshot Docusaurus docs** → ship-shaped artifacts (`build:dist`) → **SEA binary** for the **current OS/arch**, then **replace whatever `thonnas` resolves to on PATH** with that binary and confirm **`thonnas --version`**.

**Canonical scripts:** `components/cli-node-thonnas-cli/package.json` (`test`, `build`, `version:bump`, `build:dist:*`, `build:sea:*`) and `components/web-react-docusaurus/package.json` (`sync-cli-version`, `version:docs`). **SEA builder:** `scripts/build-sea.js` (requires **Node.js 25.5+** for `node --build-sea`).

---

## Input

- **`env`** (required): `beta` or `prod` (case-insensitive).
  - Maps to **`npm run build:dist:beta`** / **`npm run build:sea:beta`** with `THONNAS_ENV=beta`, or **`build:dist:prod`** / **`build:sea:prod`** with `THONNAS_ENV=production`.

Optional (only if the user asks):

- **`version:bump` segment:** default is **patch**; pass **`--minor`** or **`--prerelease`** to `scripts/bump-version.js` behavior.
- **Docs snapshot:** default is **no frozen docs snapshot**. Run `npm run version:docs` only when the user asks to snapshot/release docs for this CLI version.

---

## Preconditions

- [ ] Shell with **`npm`** and **`node`** on PATH; repo root or CLI component path is known.
- [ ] **Node 25.5+** for SEA (`node --version`). If the default Node on PATH is older, **switch with nvm** (see below) *before* **`npm test`** so the whole pipeline uses one toolchain.
- [ ] User understands **`version:bump` edits** `thonnas-package.json` (preferred) / `package.json` — **commit** after if desired.
- [ ] User understands `npm run version:docs` edits Docusaurus `versioned_docs/`, `versioned_sidebars/`, and `versions.json`; run it only for an intentional frozen docs snapshot.
- [ ] A **`thonnas`** entry exists on PATH (global npm install or custom); replacing it **overwrites** the resolved path (see **Windows shims** below).

---

## Node 25.5+ — use nvm when default Node is too old

**SEA** (`build:sea`) needs **`node --build-sea`**, which **`scripts/build-sea.js`** gates at **Node ≥ 25.5.0**. At the **start** of this playbook (before step 2), check:

```bash
node --version
```

If the major/minor is below **25.5**, **do not** rely on the system default — use **nvm** (or **nvm-windows**) in **the same shell** you use for all steps:

| Environment | Typical commands |
|-------------|------------------|
| **macOS / Linux / Git Bash** (nvm installed) | `nvm install 25` then `nvm use 25` (or `nvm install 25.5.0` / `nvm use 25.5.0` to pin). |
| **Windows** ([nvm-windows](https://github.com/coreybutler/nvm-windows)) | `nvm install 25.5.0` then `nvm use 25.5.0` (use any **25.x ≥ 25.5**). |

Re-check:

```bash
node --version
```

Only continue when **≥ v25.5.0**. If nvm is **not** installed, install it or use a Docker/devcontainer with Node 25.5+ instead.

---

## Steps (run from repo root unless noted)

**1. Resolve CLI directory**

- `CLI_DIR` = `components/cli-node-thonnas-cli` (absolute path recommended).
- `DOCS_DIR` = `components/web-react-docusaurus` (absolute path recommended).

**2. Run CLI tests**

```bash
cd "$CLI_DIR" && npm test
```

**3. Run CLI build**

```bash
cd "$CLI_DIR" && npm run build
```

**4. Run version bump**

```bash
cd "$CLI_DIR" && npm run version:bump
```

(Add `--minor` or `--prerelease` only if the user requested them.)

**5. Sync Docusaurus CLI version**

After the CLI version bump, update the docs component's generated CLI version file:

```bash
cd "$DOCS_DIR" && npm run sync-cli-version
```

This writes **`components/web-react-docusaurus/generated/cli-version.json`** from **`components/cli-node-thonnas-cli/thonnas-package.json`**. `npm start` and `npm run build` also run this automatically, but this playbook runs it explicitly so the working tree reflects the bumped CLI version immediately.

**6. Optionally snapshot Docusaurus docs for this CLI version**

Run this **only if the user asked for a frozen docs snapshot/release docs version**:

```bash
cd "$DOCS_DIR" && npm run version:docs
```

This runs `scripts/docs-version-from-cli.mjs`, which reads the bumped CLI version and executes `docusaurus docs:version <cli-version>`. It updates `versioned_docs/`, `versioned_sidebars/`, and `versions.json`.

If a docs version for the same CLI version already exists, stop and report that the snapshot already exists instead of overwriting it unless the user explicitly asks how to refresh it.

**7. Run `build:dist` for `env`**

- If `env` is **beta:** `npm run build:dist:beta`
- If `env` is **prod:** `npm run build:dist:prod`

```bash
cd "$CLI_DIR" && npm run "build:dist:${ENV}"
```

(`build-dist.js` runs **`npm run build` again**, so the **bumped** version is reflected in `dist/` before the tarball is produced.)

**8. Run `build:sea` for `env`**

Requires **Node 25.5+** in this shell (**Node 25.5+ — use nvm** above if `build-sea` complains about the version).

- **beta:** `npm run build:sea:beta`
- **prod:** `npm run build:sea:prod`

```bash
cd "$CLI_DIR" && npm run "build:sea:${ENV}"
```

Output binary (native build, current machine): under **`artifacts/`**, name pattern:

`thonnas-cli-<version>-<platform>-<arch>` with **`.exe`** on Windows.

**9. Record resolved global `thonnas` path, then remove it**

Resolve the path **before** deleting (same shell semantics the user uses):

| Shell / OS | Command |
|------------|---------|
| Unix / macOS / Git Bash | `command -v thonnas` or `which thonnas` |
| Windows **cmd** | `where thonnas` (take first line) |
| Windows **PowerShell** | `(Get-Command thonnas | Select-Object -First 1).Source` |

- Create **`$CLI_DIR/.thonnas/tmp`** if needed.
- Append the resolved path (one line) to **`$CLI_DIR/.thonnas/tmp/last-global-thonnas-path.txt`** with a timestamp comment so the user knows what was replaced.

Then **delete** that exact path:

```bash
rm -f "$PRIOR_PATH"
```

On Windows, if `del` / `Remove-Item` is required, use that for the resolved path.

**Windows npm shims:** global install often exposes **`thonnas.cmd`** plus a **`thonnas`** stub. If **`which`** / **`command -v`** points at a **`.cmd`** shim, **do not** paste binary bytes into the `.cmd` file. Instead:

1. Resolve **npm global bin**: `npm prefix -g` → `bin` (on Windows often `%AppData%\npm`).
2. Remove **`thonnas`**, **`thonnas.cmd`**, and **`thonnas.ps1`** there if present (only if the user intends to replace global npm-installed CLI).
3. Copy the SEA artifact as **`thonnas.exe`** into that **same directory** (Windows), ensuring that directory remains **before** other conflicting entries on PATH.

Still save the **original** resolved path (from step 9) into **`last-global-thonnas-path.txt`** for audit.

**10. Copy the new SEA artifact to the prior location**

Compute **`SRC`** from **`artifacts/`** using the **current** version and OS (matches `scripts/build-sea.js` native naming):

```bash
cd "$CLI_DIR"
VERSION=$(node -p "require('./thonnas-package.json').version")
PLAT=$(node -p "process.platform")
ARCH=$(node -p "process.arch")
if [ "$PLAT" = "win32" ]; then EXT=".exe"; else EXT=""; fi
SRC="$CLI_DIR/artifacts/thonnas-cli-${VERSION}-${PLAT}-${ARCH}${EXT}"
```

- Verify **`SRC`** exists.
- **Unix / macOS:** `cp "$SRC" "$PRIOR_PATH"` then **`chmod +x "$PRIOR_PATH"`** (use `PRIOR_PATH` only if it was a real executable path, not a `.cmd`).
- **Windows (recommended npm-bin layout):** `copy` / `Copy-Item` the artifact to **`thonnas.exe`** in the global npm bin directory.

**11. Verify on the host**

```bash
thonnas --version
```

Expect output matching **`VERSION`** from `thonnas-package.json` (and consistent with SEA inject path in `build-sea.js`).

---

## Failure handling

- If **`command -v thonnas`** is empty: stop and tell the user to install or link `thonnas` onto PATH first, or to pass an explicit target path (out of scope for this playbook unless they ask).
- If **`npm test`** fails: stop; do not bump or ship artifacts unless the user explicitly overrides.
- If **`npm run sync-cli-version`** fails: stop before building artifacts; the CLI version has already been bumped, but docs are not synced.
- If **`npm run version:docs`** fails: stop if the user requested a frozen docs snapshot; do not continue to ship artifacts until the docs snapshot issue is understood, unless the user explicitly says to continue without snapshotting docs.
- If **`npm run build`**, **`npm run build:dist:*`**, or **`npm run build:sea:*`** exits non-zero (any compile/packaging step): **stop** the playbook; **do not** replace the global **`thonnas`** binary. If **`version:bump`** has **not** run yet, do **not** run it. If **`version:bump`** already ran, remind the user version files may already be incremented—they can revert before retrying unless they explicitly override.
- If **SEA build** fails on Node \< 25.5: report it; **first** retry with **nvm** / **nvm-windows** (`nvm install` + `nvm use` for **≥ 25.5.0**) in the same shell, then re-run from **`npm run build:sea:*`**. If nvm is unavailable, suggest upgrading the default Node install or using a Docker/devcontainer with Node 25.5+.

---

## Notes

- **`build:sea`** already runs **`npm run build`** internally; steps 3 and the builds inside `build:dist` / `build:sea` mean multiple compiles — acceptable for correctness after **`version:bump`**.
- **`THONNAS_SEA_OUTPUT`**: if set, SEA output may not be under `artifacts/`; resolve the actual output from the build log (`Created …`).
- To expose this as a Cursor slash command, copy or mirror **`deploy-local-cli.md`** under **`.cursor/commands/`** (see repo conventions / `generate-rules.sh` if your aggregate includes commands).

