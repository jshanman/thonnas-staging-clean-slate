# Design: `thonnas lib ci`, full-graph `lib install`, and lib dev-link

**Status:** Design only — do not implement from this document until a follow-up explicitly asks for code.
**CLI surface:** `thonnas lib ci`, `thonnas lib install [@pkg]`, `thonnas lib dev-link`, `thonnas lib dev-unlink`, committed `thonnas-package-lock.json`
**Related code today:**

| Area | Location |
|------|----------|
| Explicit lib install | `src/commands/lib/install.ts` |
| Copy into `.thonnas/libs/{key}` | `src/lib/lib-installer.ts` (`installLoadedLib`, `getLibInstallKey`) |
| Lib-only dep filter (must change for authoring) | `src/lib/package-dependency-policy.ts` (`filterDependenciesForPackageType`) |
| Lib discovery (already follows dir links) | `src/lib/discovery.ts` (`discoverLibs`, `collectLibPackagePaths`, `isDirectoryOrSymlinkToDir`) |
| Libs dir | `src/lib/thonnas-paths.ts` → `.thonnas/libs` |
| Mixed install routing | `src/commands/install.ts` (and component/module install) |
| Component worktree link | `src/commands/component/dev-link.ts`, `src/lib/dev-link-worktree.ts`, `src/lib/dev-link-symlink.ts` |
| Module worktree link | `src/commands/module/dev-link.ts`, `.thonnas/module-dev-links.json` |
| User docs | Docusaurus `modules/thonnas-docs/docs/cli/commands/lib.md`, `docs/concepts/libs.md` |

**Product correction:** there is **no** “restore-all” `thonnas lib install` with no args. That job is **`thonnas lib ci`** (npm’s **clean install**, not “continuous integration”). `lib install` always means **follow the graph**, including components and modules a lib declares.

---

## 1. Goal

Make Thonnas libs behave like **npm `node_modules`**: replaceable copies (or local links) under `.thonnas/libs/`, not an AI starting point, not a module host, loadable by the CLI and by components at runtime.

Command split:

| Command | Role | npm analog |
|---------|------|------------|
| `thonnas lib ci` | Deploy / clone / pipeline. Wipe copied libs, materialize **exactly** the locked lib versions. Never write the manifest or lock. Never patch `components/`. | `npm ci` (**clean install**) for `.thonnas/libs/` |
| `thonnas lib install [@pkg]` | Authoring. Resolve and install the **full graph** of that lib (or every declared lib), including **components and modules** on its `dependencies` (and transitives). May write manifest + lock. | `npm install` starting from lib roots |
| `thonnas lib dev-link` | Point `.thonnas/libs/{key}` at a git worktree of the real lib repo. | (no npm equivalent; same idea as `thonnas component dev-link`) |

**Hard product rules (do not violate):**

1. **Lib ≠ AI starting point.** In a consuming project, `.thonnas/libs/{key}` is not owned source. New strategies for a sealed catalog lib belong in a **project overlay** (`project/docs/rules/strategies/` via existing `thonnas ai sync` project sources), not inside the installed lib. Lib-author edits happen in the **lib repo / worktree**.
2. **Lib ≠ module host.** `thonnas module install` must not patch **into** `.thonnas/libs/`. A lib **may** list components and modules on `dependencies` (honest coupling, e.g. sdlc/pm compose joining `thonnas-network`). Those edges are **install actions** for `lib install` and **presence checks** for `lib ci`.
3. **Component/module source is committed.** Deploy must not run `thonnas install` or `thonnas lib install` (those mutate `components/`). Deploy runs **`thonnas lib ci`**.
4. **Install destination is determined by `thonnas.package_type` inside the downloaded tarball**, not by package name and not by the author’s current monorepo layout. A `0.1.0` component tarball stays a component forever. A later `0.2.0` (or a new package name) with `package_type: lib` installs under `.thonnas/libs/`.
5. **Dev-link is local.** Link targets are not committed as lib contents (`.thonnas/libs/` is already gitignored). The **state file** (paths) may be committed so `--apply` works after clone. US-4 (do not clobber a live link) applies to **both** `lib ci` and `lib install`.

**One lockfile.** Do not invent a second lock. **Every successful authoring install writes it** (§3.1.1). `lib ci` reads it and never writes it.

Out of scope for implementation of *this* design: converting baseline packages to libs, `project/strategies` overlay merge beyond what `ai sync` already does, general `require('@thonnas/…')` for Nest/Go/Dart, module install **into** libs, changing component/module dev-link behavior except sharing helpers, and the **`thonnas update` command** (lock schema must support it; the command itself is a follow-up).

**In scope:** lockfile convention, `lib ci`, full-graph `lib install`, lib dev-link, US-4 overwrite guard, and **db-migrate handler lookup from both `components/{key}` and `.thonnas/libs/{key}`**. Do not ship a no-arg `lib install` that only copies libs.

---

## 2. Current behavior (gaps)

What already works:

- `thonnas lib install @thonnas/foo[@version]` copies a lib and (today) only its **lib** transitive deps as **siblings** under `.thonnas/libs/{key}` via the shared install graph. Component/module deps of a lib are **skipped** (`filterDependenciesForPackageType`).
- `thonnas install` with no args installs **components, modules, and libs** together (patches + copies). Routing uses `loaded.thonnasPackage.thonnas.package_type` from the extracted tarball.
- `installLoadedLib` already **rejects** `package_type !== 'lib'` (`Package … is not a Thonnas lib`).
- `discoverLibs` already treats symlink/junction children as directories (`isDirectoryOrSymlinkToDir` uses `fs.stat`, which follows links).
- `.thonnas/libs/` is gitignored (`ensureOperationalThonnasGitignored`).
- AI provider host already resolves `@thonnas/*` requires to `.thonnas/libs/{key}` via `withThonnasLibsResolveHook`.

What is missing:

| Gap | Today |
|-----|--------|
| Clean install (`lib ci`) | No command. `LibInstallCommand` throws if `args.length === 0`. |
| Full-graph `lib install` | Lib graphs drop component/module deps (warning + skip). Authoring cannot pull infra a lib honestly depends on. |
| Lockfile | No committed pin file. `.thonnas/installed-packages.json` is a local install receipt, not `package-lock.json`. |
| Clean git | Explicit lib install sets `requiresCleanGit: true` (correct once it can patch components). A future `lib ci` must **not** require a clean tree. |
| Lib dev-link | No `lib dev-link` / `dev-unlink` / `--apply` / `--list`. Component link always targets `worktree/components/{name}`. |
| Clobber | `installLoadedLib` and `installLibDependencies` unconditionally `fs.remove(destination)` then copy. A live junction/symlink is destroyed. |
| Discovery test | No regression test that a symlink/junction child under `.thonnas/libs/` is listed by `discoverLibs`. |
| Mode | Component/module dev-link are workspace-only. Consuming app projects are **project** mode. |
| db-migrate handler | `DbMigrateHandlerRegistry.resolveComponentDir` only joins `components/{key}`. A lib-flavored `dbmigrate-thonnas` is invisible to `thonnas db-migrate` after `lib ci`. |

---

## 3. Design decisions (required answers)

### 3.1 Manifest vs lock — source of truth for `lib ci`

**Pick:** one committed **`thonnas-package-lock.json`** at the project root (next to `thonnas-package.json`). `lib ci` is `npm ci` for libs: exact versions from that lock, never `semver.maxSatisfying` against the registry, never rewrite the lock or `thonnas-package.json`.

The suggested `thonnas-package_lock.json` name is the same artifact; **use hyphens** (`thonnas-package-lock.json`) to match `thonnas-package.json` and npm’s `package-lock.json`. Do **not** put it under `.thonnas/`.

| File | Role | npm analog | Commit? |
|------|------|------------|---------|
| `thonnas-package.json` | Declared ranges / exact pins the project *allows* | `package.json` | yes |
| `thonnas-package-lock.json` | Exact resolved graph last authored and tested | `package-lock.json` | **yes** |
| `.thonnas/installed-packages.json` | Local install receipt | none (not a lock) | no (dual-write for compatibility; `lib ci` does not use it as a pin) |

**Authoring (`npm install` analog):** every command that installs packages into the project **must** update `thonnas-package-lock.json` before it exits 0. See **§3.1.1** — this is not optional and is not limited to `lib install`.

1. Resolve ranges with `VersionResolver`.
2. Install the graph (see §3.7 / §4.1 for what `lib install` includes).
3. **Rewrite/merge the lock** from the resolved graph: every node (lib, component, module, transitives, resolved one-of).
4. Dual-write `.thonnas/installed-packages.json` so existing `isInstalled` callers keep working.

### 3.1.1 Lock write contract (all install entry points)

`thonnas-package-lock.json` is only useful for `lib ci` if **every** authoring install path writes it. A `component install` that patches `components/` but leaves the lock stale will fail `lib ci` (or worse, let deploy disagree with git). Same for `module install`, mixed `thonnas install`, and `lib install`.

**Implementation:** one helper in `src/lib/package-lock.ts` (e.g. `writeThonnasPackageLock` / `mergeResolvedGraphIntoLock`). **Do not** duplicate lock I/O in each command. After a **successful** install graph, the command calls that helper. A failed or rolled-back install must **not** leave a half-updated lock (write last, atomically: temp file + rename). `--dry-run` must **not** write the lock.

| Command (and aliases) | What it installs | Lock action on success |
|------------------------|------------------|------------------------|
| `thonnas install` / `thonnas i` (no packages) | Full root graph: components, modules, libs | **Replace** `packages` with the resolved reachable set |
| `thonnas install pkg [pkg…]` / `thonnas i pkg…` | Named packages + their graphs (routed by tarball `package_type`) | **Merge** each resolved subgraph |
| `thonnas component install <pkg>` / `thonnas component i` / `thonnas c install` if that alias exists | That component + graph | **Merge** subgraph |
| `thonnas module install <pkg>` / `thonnas module i` | That module + graph (including host components those patches need) | **Merge** subgraph |
| `thonnas lib install` (no pkg) | All declared libs + full graphs (incl. component/module deps) | **Merge** (or replace if the resolved set is exactly the new lib closure union existing lock — pick **merge** so unrelated root components already in the lock are kept) |
| `thonnas lib install <pkg>` / `thonnas lib i` | That lib + full graph | **Merge** subgraph |
| `thonnas lib ci` / `thonnas lib clean-install` | Locked libs only | **Never write** |
| `thonnas init` (or AI provider bootstrap) **if** it installs packages into this project | Whatever it copies/records | **Merge** those packages. If init only writes a scaffold and does not install registry packages, no lock write. |

“Variants” means: `--yes`, `--json`, `--use-local-packages`, `--ai-provider`, `--skip-ai-validation`, `--use-ai-merge`, extra package args, and any other flags. Flags change *how* install runs, not *whether* the lock is written. The only exceptions are `--dry-run` and a non-zero exit.

**Must record in the lock (every node actually installed or already in the resolved graph for that command):**

- `name`, exact `version`, `package_type` from the **tarball**
- `key`
- `direct` (root manifest vs transitive)
- declared `dependencies` ranges from that package’s manifest
- `resolved_one_of` when a one-of group was chosen
- `integrity` / `resolved` when the loader has them

If a command installs a component, that component **and** its lib/module transitives that were part of the plan go into the lock — not only the named argument.

**AC-LOCK-1:** After `thonnas install --yes` (no args) in a mixed project, `thonnas-package-lock.json` exists and lists every installed component, module, and lib at exact versions.  
**AC-LOCK-2:** After `thonnas component install @thonnas/foo`, the lock contains `@thonnas/foo` and the subgraph that command resolved.  
**AC-LOCK-3:** After `thonnas module install @thonnas/tm-bar`, same for that module’s subgraph.  
**AC-LOCK-4:** After `thonnas lib install @thonnas/baz` (lib with a component dep), the lock contains the lib **and** that component.  
**AC-LOCK-5:** `thonnas lib ci` does not change lock bytes.  
**AC-LOCK-6:** Failed install / `--dry-run` does not write or truncate the lock.

**`thonnas lib ci` (`npm ci` analog, libs only):**

1. Reject any package argument (project-wide, like `npm ci`).
2. Require `thonnas-package.json` and **`thonnas-package-lock.json`**. Missing lock → fail (AC-CI-6). Do not generate a lock (that would float ranges).
3. **Validate lock vs root manifest** (fail, do not repair — AC-CI-3):
   - Every root key in `thonnas-package.json` `dependencies` exists in the lock.
   - The lock’s exact `version` **satisfies** the manifest range (`semver.satisfies`).
   - Every `direct: true` lock entry exists on the root manifest.
   - Extra lock entries (transitives, resolved one-of packages) are allowed.
   - Disagree → fail: “manifest and lock disagree; run `thonnas install` or `thonnas lib install` on an authoring machine.”
4. **Peer check (AC-CI-5):** for every lock entry with `package_type: lib`, each of its `dependencies` (and resolved one-of) whose lock `package_type` is `component` or `module` must **already exist on disk** (see §3.8). Missing or wrong version → fail. Name the package. Tell the operator to run `thonnas install` / `thonnas lib install` on an authoring machine and **commit** component/module source. **Do not** download or patch those packages.
5. **Wipe** existing **copied** directories under `.thonnas/libs/` (AC-CI-1). **Do not** wipe a symlink/junction (US-4) unless `--replace-dev-link`. Leftover copies whose keys are not in the lock are deleted as part of the wipe. Leftover **links** whose keys are not in the lock: leave them, warn.
6. Install **only** lock entries with `package_type: lib`. Load that **exact** version. Do not call `VersionResolver` on a range.
7. **Do not write** `thonnas-package.json` or `thonnas-package-lock.json` (AC-CI-2).
8. Destination type is still verified when a lib tarball is loaded (US-2): if the tarball is not a lib, fail (corrupt/mismatched lock).

**Empty project:** no dependencies and no lock (or empty `packages`) → success, `count: 0`. Dependencies present and no lock → **fail**.

**Why components and modules belong in the lock even though `lib ci` does not install them:** they are part of the authored graph and are the peer set `lib ci` checks. A later `thonnas update` needs the same map.

**Integrity:** store registry `integrity` / checksum when `PackageLoader` has it. `lib ci` verifies it the same way explicit install already verifies tarball checksums. If a lock entry has no integrity (legacy/local mocks), skip the check and still pin the version.

### 3.2 Outdated copy vs outdated link

Applies to **`lib ci` and `lib install`** (US-4).

| Destination | `lib ci` | `lib install` |
|-------------|---------|----------------|
| Missing | Copy locked/resolved tree | Copy resolved tree |
| Real directory, version matches | **Wipe then recopy** (clean install) | skip (`already-installed`) |
| Real directory, version differs | Wipe then copy locked tarball | `fs.remove` + copy |
| Symlink/junction (any version) | **Do not wipe or copy.** Skip with warning unless `--replace-dev-link` | Same |

`lib ci` always rebuilds copied trees (npm ci deletes `node_modules` first). Matching versions are not a skip for copies.

“Version matches” (for `lib install` skip) means on-disk `thonnas-package.json` `version` equals the resolved/lock version. If the directory exists but has no parseable manifest, treat as outdated copy and replace (unless it is a link).

### 3.3 State file

**Pick: split file** `.thonnas/lib-dev-links.json`.

Do **not** reuse `.thonnas/dev-links.json` with namespaced keys (`lib:architecture-thonnas`).

**Why split:**

- Module links already live in `.thonnas/module-dev-links.json` for the same reason: collision and apply semantics.
- Component `--list` / `--apply` iterate every `dev_links` entry and assume the link path is `components/{name}`. Mixing lib entries would require every component consumer to skip a prefix or `kind` field — easy to miss.
- Lib keys (`architecture-thonnas`) can collide with historical component folder names during the component→lib transition.

Schema is in [§6](#6-state-file-schema). The file is **not** gitignored (same policy as `dev-links.json`) so `--apply` works after clone. `.thonnas/libs/` remains gitignored; the symlink itself is never committed as content.

### 3.4 Source-repo clean check

**Create (`thonnas lib dev-link --lib … --source …`):** yes — reuse `ensureSourceRepoClean(sourceRepoRoot)`. A dirty source repo must not be snapshotted into a new worktree branch.

**`--apply`:** no clean check on the source repo. If the recorded worktree already exists, recreate the link only. If the worktree is missing, recreate it from the recorded source **only if the source is clean**; otherwise fail that entry with a clear error and continue other entries (same “warn and continue” pattern as component `--apply`).

**`--list`:** never requires clean git.

### 3.5 `thonnas.key` vs folder name

Install destination and link path are always `.thonnas/libs/{key}` where `key = getLibInstallKey(pkg)`:

- `thonnas.key` if set and filesystem-safe
- else last segment of the package name (`@thonnas/architecture-thonnas` → `architecture-thonnas`)

`--lib <key>` on dev-link / dev-unlink must be that same key (not the scoped npm name). If the user passes a scoped name, normalize to the last segment, then **verify** against `getLibInstallKey` of the discovered package root and fail if they disagree.

`discoverLibs` already records `key: pkg.thonnas.key || path.basename(libPath)`. After this work, discovery should prefer `getLibInstallKey` when the package parses, so a mismatched folder name is visible as unhealthy rather than silently becoming a second identity.

### 3.6 db-migrate handler load (in scope)

`lib ci` is useless for `thonnas db-migrate` unless the CLI can load the handler from a lib. Today `DbMigrateHandlerRegistry.resolveComponentDir` only joins `projectRoot/components/{key}` and errors if missing.

**Pick:** keep the change local to `DbMigrateHandlerRegistry`. Probe both trees; do not invent a new plugin host or change `thonnas db-migrate` flags.

Rename `resolveComponentDir` → `resolveImplementationDir`. Lookup order:

1. **`.thonnas/libs/{key}`** (via `getLibsDir`; `isDirectoryOrSymlinkToDir` so a lib **dev-link** works)
2. **`components/{key}`** (workshop / still-a-component pins)

`key` is still `normalizeImplementationKey` (`dbmigrate-thonnas`, or last segment of `@thonnas/dbmigrate-thonnas`). Default key remains `dbmigrate-thonnas`; `THONNAS_DB_MIGRATE_IMPLEMENTATION` still overrides.

Rules:

- A candidate counts only if it exists as a directory-or-link **and** has `thonnas-package.json`.
- Handler file paths in `thonnas["config.thonnas.handlers"]["db-migrate"]` stay relative to that package root (`importHandler` already uses that directory). No change to specifier syntax.
- If **both** candidates exist: use the **lib** path (step 1) and **warn** that `components/{key}` was ignored. That way a leftover component folder cannot shadow a live lib / dev-link. Workshop with only `components/dbmigrate-thonnas/` is unchanged (step 2).
- If neither exists: fail and name **both** paths tried. Tell the user to run `thonnas lib ci` (or install the component). Do not say “component” only.
- Error copy that currently says `Component "${implementation}" does not declare db-migrate handler` should say **implementation** / include `package_type` from the manifest when present.

**Not in this change:** config, infra, or other CLI handler registries that still hardcode `components/`. Same dual-lookup pattern, later. AI-provider resolve already uses `.thonnas/libs/`.

### 3.7 Libs may depend on components and modules (authoring)

Today `filterDependenciesForPackageType` **drops** non-lib deps of a lib. That protected deploy by making restore-all unable to patch `components/`. Deploy is now **`lib ci`**, which never follows those edges as installs.

**Pick:**

- **Authoring (`lib install` / `thonnas install`):** keep component and module dependencies of a lib. Walk them with the **same install pipeline** those types already use (patches, destination trees, recording on root manifest/lock). Transitives included. One-of groups on a lib are resolved like today on mixed install (`--yes` picks default / first; otherwise prompt).
- **Deploy (`lib ci`):** do **not** install those edges. **Check** they are already on disk (§3.8).
- **`thonnas module install` into `.thonnas/libs/`:** still forbidden. Modules patch into **components**, not into lib trees.
- **`thonnas lib install @thonnas/some-component`:** still **fails** if the **tarball** is `package_type: component` (US-2 / AC-IN-3). The allowed path is installing a **lib** that *depends on* that component.

Change `filterDependenciesForPackageType` so lib packages no longer skip `component`/`module` deps. Keep skipping only truly invalid types (unknown / non-thonnas). Publish-time validators should allow lib → component/module `dependencies`; they must still reject module **targets** inside a lib.

### 3.8 “Already present” for component/module peers (`lib ci`)

For each required non-lib package in the lock graph of a locked lib:

| `package_type` | Present iff |
|----------------|-------------|
| `component` | `components/{key}/thonnas-package.json` exists and parses; `version` equals the lock version |
| `module` | `discoverModules` (or equivalent) finds that package name/key under a component `module_path`; on-disk version equals the lock version |

Missing path, unreadable manifest, or version mismatch → **fail** the `lib ci` run (do not skip). Message names `name@version`, `package_type`, expected path, and the authoring commands.

### 3.9 No-arg `lib install` vs `thonnas install`

**Pick:** `thonnas lib install` with **no package** = authoring install of **every declared lib** at the root **and** their full graphs (components/modules/transitives). It is **not** an error, and it is **not** `lib ci`.

Root dependencies that load as `component` or `module` and are **not** reached from a lib graph are **not** installed by no-arg `lib install` (log `skipped` / `not-a-declared-lib`). Use `thonnas install` to materialize the whole project.

`thonnas lib ci` with a package argument → **error** (usage: `thonnas lib ci` is project-wide).

---

## 4. Command surface and flags

```
thonnas lib install [@pkg]     # full graph (authoring); may write manifest + lock
thonnas lib ci                 # clean-install libs from lock (deploy); no manifest/lock writes
thonnas lib dev-link …
thonnas lib dev-unlink …
```

Optional alias: `thonnas lib clean-install` → same as `lib ci` (npm documents `clean-install` as the long name). Do **not** alias `ci` to `install`.

### 4.1 `thonnas lib install [package]`

Commander today: `lib install <package>` (required). Change to **optional** `[package]`. Behavior is **always full-graph authoring**, never lib-only restore.

| Invocation | Behavior |
|------------|----------|
| `thonnas lib install` | Every **root** dep whose tarball (or lock `package_type` when classifying) is `lib`, plus each lib’s **full** graph (libs + components + modules + transitives). Update root manifest as needed for newly pulled packages; **update the lock**. |
| `thonnas lib install @thonnas/foo` | That package must be a **lib** tarball (else fail AC-IN-3). Install it + full graph. Record the lib on root `thonnas-package.json` if it is a direct install; record newly installed component/module deps too (AC-IN-2). **Update the lock**. |
| `thonnas lib install @thonnas/foo@1.2.3` | Same, pinned version. |
| `thonnas lib i …` | Existing alias of **install**, not `ci`. |

| Flag | Notes |
|------|--------|
| `-y, --yes` | No prompts (one-of on the graph: auto-pick like mixed `thonnas install --yes`). |
| `--json` | `{ ok, libs, components, modules, skipped, count }` — `count` = packages **installed this run** (all types). |
| `--replace-dev-link` | Replace a linked `.thonnas/libs/{key}` with a published copy. Default **off**. Does not apply to `components/` (those are not links in this feature). |
| `--use-local-packages` | Existing global. |
| `--force` | Bypasses preflight (not US-4). Must **not** imply `--replace-dev-link`. |

**Preflight:** `requiresCleanGit: **true**` (patches committed component/module trees). `requiresLock` / `checkNodeVersion` / `requiresGitRepo`: true.

**`lib install` does:** apply component/module patches via existing installers; copy libs; write manifest/lock.

**`lib install` does not:** wipe unrelated libs (not a clean install); run `thonnas ai sync` (mixed `thonnas install` still may). Authoring that needs AI files should run `thonnas ai sync` separately.

**`--json` shape:**

```json
{
  "ok": true,
  "libs": [
    { "name": "@thonnas/sdk-thonnas", "version": "1.0.0", "key": "sdk-thonnas", "path": "/abs/.thonnas/libs/sdk-thonnas" }
  ],
  "components": [
    { "name": "@thonnas/infra-docker", "version": "1.2.0", "key": "infra-docker", "path": "/abs/components/infra-docker" }
  ],
  "modules": [],
  "skipped": [
    { "name": "@thonnas/api-nest", "reason": "not-a-declared-lib", "package_type": "component" },
    { "name": "@thonnas/arch-thonnas", "reason": "dev-linked", "key": "architecture-thonnas", "link_target": "/abs/worktrees/…" }
  ],
  "count": 2
}
```

### 4.2 `thonnas lib ci`

New subcommand. No package argument.

| Flag | Notes |
|------|--------|
| `-y, --yes` | No prompts (there are none). For pipelines. |
| `--json` | `{ ok, libs, skipped, missing_peers, count }` |
| `--replace-dev-link` | Unlink then recopy that lib from the lock. Default **off**. |

**Preflight:** `requiresCleanGit: **false**` (AC-CI — libs are gitignored; `ci` must not write committed files). `requiresLock` / `checkNodeVersion` / `requiresGitRepo`: true.

**`lib ci` does not:** patch `components/`; write `thonnas-package.json`; write `thonnas-package-lock.json`; resolve ranges; install modules; run `thonnas ai sync`.

**Skip reasons** (success path): `already-linked` (dev-link preserved), `not-lib` is **not** a skip — non-lib lock entries are peer-checked or ignored as non-lib-installs, never “skipped success” for a missing peer.

**`--json` on peer/lock failure:** `ok: false`, `error`, `missing_peers: [{ name, version, package_type, expected_path }]`.

### 4.3 `thonnas lib dev-link`

Must work in **project mode and workspace mode** (AC-3.9). Do **not** call `ModeGuard.requireWorkspaceMode`. Default CLI mode is already `project`; consuming apps need this.

| Form | Meaning |
|------|---------|
| `thonnas lib dev-link --lib <key> --source <path>` | Create worktree + link |
| `thonnas lib dev-link --list` | List lib links from the state file |
| `thonnas lib dev-link --apply` | Recreate links from the state file |

**Aliases:**

| Primary | Alias | Why |
|---------|-------|-----|
| `--lib <key>` | `--name <key>` | Parallel to `--component`; `--name` is shorter at the keyboard |
| `--source <path>` | (none) | Same as component |
| `--list` / `--apply` | (none) | Same as component |

`--lib` and `--name` are mutually equivalent; if both are passed they must match.

`--list` / `--apply` are exclusive with `--lib`+`--source` (same as component: those flags short-circuit). Combining `--list` and `--apply` is an error.

**Worktree isolation (reuse helpers):**

- Directory: `../worktrees/<libKey>-<targetSlug>` via existing `getWorktreeName` + `getWorktreePathAbsolute`
- Branch: `worktree/<libKey>-<targetSlug>` via existing `getWorktreeBranchName`
- `targetSlug` = `getTargetProjectSlug(consumingProjectRoot)` (basename of the **consuming** project, not the lib repo)

Do not require the consuming project to dirty the lib repo’s current branch.

**Package root inside the worktree** (`findLibPackageRoot(worktreeAbs, key)`), first match wins:

1. `{worktree}/thonnas-package.json` and `package_type === 'lib'`
2. `{worktree}/libs/{key}/thonnas-package.json` and `package_type === 'lib'`
3. `{worktree}/components/{key}/thonnas-package.json` and `package_type === 'lib'` (transition layout while a package is copied out of the baseline monorepo)

Fail if none exist, if more than one matches **with conflicting `thonnas.key` / package name**, or if the matched manifest’s `package_type` is not `lib`. If (1) exists but is not a lib, do **not** fall through to (2)/(3) silently — fail with “root manifest is `package_type=component`; this is not a lib repo”. Fall-through is only when (1) is **absent**.

`--source` may be the lib repo root **or** a path inside it (`libs/{key}`, `components/{key}`). If it is not a git root, walk to `getGitRoot` (same as component) and then run package-root discovery on the worktree after creation.

**Link:** `.thonnas/libs/{key}` → package root inside the worktree. Reuse `createDevLink` (Windows junction, Unix directory symlink).

**Gitignore:** do **not** add a managed `.gitignore` section. `.thonnas/libs/` is already ignored. No `--skip-gitignore` on lib commands.

**`--list` columns:** lib key, source (as stored), worktree path, branch, link path, healthy?

Healthy = destination exists, `lstat` is a symlink/junction, `realpath` matches the expected package root (or at least exists and parses as `package_type: lib` with matching key).

**`--apply`:** for each state entry, resolve source + worktree; create worktree if missing (clean-source rule in §3.4); `createDevLink` at `.thonnas/libs/{key}`. Skip and warn if the destination exists and is **not** a link (do not delete a real published copy). **`--apply` never deletes a real directory**. Document: to convert a copy into a link, delete `.thonnas/libs/{key}` first (it is gitignored) then `--apply`.

### 4.4 `thonnas lib dev-unlink --lib <key>`

Removes the symlink/junction at `.thonnas/libs/{key}` via `removeDevLink` (does not follow the link). Deletes the state-file entry. **Keeps the worktree** by default.

| Flag | Default | Behavior |
|------|---------|----------|
| `--lib <key>` / `--name <key>` | required | Which link |
| `--delete-worktree` | off | If set: `ensureWorktreeClean` then `git worktree remove` on the recorded worktree. If dirty, fail (do not delete). |
| `--yes` | | No prompts (unlink has none unless we add a confirm for `--delete-worktree`; with `--delete-worktree` and without `--yes`, prompt once). |

Do **not** require a clean worktree when only removing the link. Lib unlink’s default is “detach the consumer”; the author’s worktree can stay dirty.

### 4.5 Shared `installLoadedLib` contract (US-4)

All callers must go through the same guard:

- `LibInstallCommand`
- `LibCiCommand`
- `InstallCommand.installPackage` (mixed `thonnas install`)
- `ComponentInstallCommand` / `ModuleInstallCommand` when they route `package_type: lib`
- `installLibDependencies` (AI provider `init-bootstrap`) — **same `lstat` guard** on each sibling destination

```
lstat(dest)
  missing → copy
  isSymbolicLink() → skip (or replace if options.replaceDevLink)
  else → fs.remove + copy
```

Use `lstat`, never `stat`, before `remove`.

When skipping a link, do **not** `recordInstallation` as a published copy. Log the skip; leave tracker as-is. `discoverLibs` still sees the live tree.

When `--replace-dev-link`: `removeDevLink` (unlink only) then copy. Never `fs.remove` on a path that `lstat` says is a link.

`lib ci` wipe: iterate `.thonnas/libs/` children; `lstat`; if symlink → skip (unless `--replace-dev-link` for keys in the lock); if directory → `fs.remove`. Then copy locked libs.

### 4.6 Mode and project root

| Command | Mode | Project root |
|---------|------|----------------|
| `lib install` / `lib ci` | both | `options.projectRoot ?? process.cwd()` (existing). Document: run from the consuming project root. |
| `lib dev-link` / `dev-unlink` | **both** (unlike component) | `findThonnasProjectRoot(cwd)` so running from a subdirectory still writes `.thonnas/libs` and `.thonnas/lib-dev-links.json` at the project that has `.thonnas/`. The walk-up already falls back to a `.thonnas` directory **without** requiring `components/`. |

Do not add `--project-root` (CLI contract: cwd inference only; see `docs/project-root-and-dev-link.md`).

---

## 5. Sequence diagrams

### 5.1 `thonnas lib ci`

```mermaid
sequenceDiagram
  participant User
  participant CLI as LibCiCommand
  participant Manifest as thonnas-package.json
  participant Lock as thonnas-package-lock.json
  participant DiskLibs as .thonnas/libs
  participant DiskComp as components/
  participant Registry as PackageLoader

  User->>CLI: thonnas lib ci
  CLI->>CLI: preflight (no clean git)
  CLI->>Manifest: read dependency ranges
  CLI->>Lock: read exact graph
  alt lock missing or stale vs manifest
    CLI->>User: fail (do not repair, do not float)
  else ok
    CLI->>Lock: collect lib entries + their component/module deps
    CLI->>DiskComp: assert each non-lib peer exists at locked version
    alt peer missing
      CLI->>User: fail (name package; use lib install on authoring machine)
    else peers present
      CLI->>DiskLibs: wipe copied dirs (skip symlink/junction)
      loop each lock entry with package_type lib
        CLI->>Registry: load exact locked version
        CLI->>DiskLibs: lstat libs/key
        alt symlink/junction
          CLI->>User: skip dev-linked
        else
          CLI->>DiskLibs: copy tarball
        end
      end
      Note over Lock: lib ci does not rewrite the lock
      CLI->>User: JSON or human: libs / skipped / count
    end
  end
```

### 5.2 `thonnas lib install` (full graph)

```mermaid
sequenceDiagram
  participant User
  participant CLI as LibInstallCommand
  participant Manifest as thonnas-package.json
  participant Lock as thonnas-package-lock.json
  participant Graph as resolveInstallDependencyGraph
  participant Comp as component/module installers
  participant Libs as installLoadedLib

  User->>CLI: thonnas lib install [@pkg]
  CLI->>CLI: preflight (clean git required)
  alt @pkg tarball is not lib
    CLI->>User: fail (US-2 / AC-IN-3)
  else
    CLI->>Graph: resolve lib + component + module transitives
    CLI->>Comp: patch/copy non-lib nodes (existing pipelines)
    CLI->>Libs: copy lib nodes (US-4 lstat guard)
    CLI->>Manifest: record new direct deps as today
    CLI->>Lock: write/merge resolved graph
    CLI->>User: libs / components / modules / skipped / count
  end
```

### 5.3 Dev-link create

```mermaid
sequenceDiagram
  participant User
  participant CLI as LibDevLinkCommand
  participant Src as lib git repo
  participant WT as ../worktrees/key-slug
  participant Link as .thonnas/libs/key
  participant State as lib-dev-links.json

  User->>CLI: --lib key --source path
  CLI->>CLI: no workspace-mode guard
  CLI->>Src: validate path, resolve git root
  CLI->>Src: ensureSourceRepoClean
  CLI->>WT: create worktree if missing (branch worktree/key-slug)
  CLI->>WT: findLibPackageRoot (flat / libs/key / components/key)
  alt package_type != lib or none found
    CLI->>User: fail with layout error
  else ok
    CLI->>Link: createDevLink (junction/symlink)
    CLI->>State: write entry (source, worktree_path, branch, package_root)
    CLI->>User: success
  end
```

### 5.4 Install / ci vs live link

```mermaid
sequenceDiagram
  participant Cmd as lib ci / lib install / thonnas install
  participant Disk as .thonnas/libs/key
  participant WT as worktree files

  Cmd->>Disk: lstat
  alt isSymbolicLink
    alt --replace-dev-link
      Cmd->>Disk: removeDevLink (unlink only)
      Cmd->>Disk: copy published tree
    else default
      Cmd->>Cmd: skip, warn "dev-linked; not overwritten"
      Note over WT: worktree contents untouched
    end
  else real directory
    Cmd->>Disk: fs.remove + copy
    Note over WT: N/A
  end
```

---

## 6. State file schema

**Path:** `<projectRoot>/.thonnas/lib-dev-links.json`  
**Commit:** yes (paths only).  
**Filename constant:** add `LIB_DEV_LINKS_FILENAME` in `src/lib/dev-links-constants.ts`.

```json
{
  "schema_version": "1.0",
  "lib_dev_links": {
    "architecture-thonnas": {
      "source": "../arch-thonnas",
      "worktree": true,
      "worktree_path": "../worktrees/architecture-thonnas-my-app",
      "branch": "worktree/architecture-thonnas-my-app",
      "base_branch": "main",
      "package_root": "."
    }
  }
}
```

| Field | Required | Meaning |
|-------|----------|---------|
| `schema_version` | yes | `"1.0"` |
| `lib_dev_links` | yes | Map keyed by **lib install key** (`getLibInstallKey`) |
| `source` | yes | Path to the lib git repo root, relative to the consuming project root when possible, else absolute (Windows drive paths). Stored with `/` separators. |
| `worktree` | yes | Always `true` for this design (no direct-symlink fallback, matching component). |
| `worktree_path` | yes | Relative path from consuming project to the worktree (`../worktrees/…`). |
| `branch` | yes | Worktree branch name. |
| `base_branch` | no | Source HEAD at create time (for future status/merge; store like component). |
| `package_root` | yes | Path **inside the worktree** to the package root: `.`, `libs/{key}`, or `components/{key}`. Used by `--apply` so it does not re-guess incorrectly if the repo later grows extra manifests. |

Helpers: `loadLibDevLinks` / `saveLibDevLinks` / `parseLibDevLinkEntry` in a new `src/lib/lib-dev-links-file.ts` (mirror `module-dev-links-file.ts`, do not overload `dev-links-file.ts`).

### 6.1 Lockfile schema (`thonnas-package-lock.json`)

**Path:** `<projectRoot>/thonnas-package-lock.json` (project root, **not** `.thonnas/`).  
**Commit:** yes.  
**Written by:** **all** authoring install entry points in §3.1.1 (`thonnas install` / `i`, `component install` / `i`, `module install` / `i`, `lib install` / `i`, with or without package args). Shared helper only — no command-local lock writers.  
**Read-only for:** `thonnas lib ci`.

```json
{
  "lockfileVersion": 1,
  "name": "@thonnas/my-app",
  "version": "1.0.0",
  "packages": {
    "@thonnas/architecture-thonnas": {
      "version": "0.2.1",
      "package_type": "lib",
      "key": "architecture-thonnas",
      "direct": true,
      "integrity": "sha512-…",
      "resolved": "https://registry.example/…/architecture-thonnas-0.2.1.tgz",
      "dependencies": {
        "@thonnas/sdk-thonnas": "^1.0.0",
        "@thonnas/infra-docker": "^1.2.0"
      }
    },
    "@thonnas/sdk-thonnas": {
      "version": "1.0.4",
      "package_type": "lib",
      "key": "sdk-thonnas",
      "direct": false,
      "integrity": "sha512-…",
      "resolved": "https://registry.example/…/sdk-thonnas-1.0.4.tgz"
    },
    "@thonnas/infra-docker": {
      "version": "1.2.0",
      "package_type": "component",
      "key": "infra-docker",
      "direct": false,
      "integrity": "sha512-…",
      "resolved": "https://registry.example/…/infra-docker-1.2.0.tgz",
      "resolved_one_of": {}
    }
  }
}
```

| Field | Required | Meaning |
|-------|----------|---------|
| `lockfileVersion` | yes | Integer. Start at `1`. Bump only on breaking schema changes. |
| `name` / `version` | yes | Copied from root `thonnas-package.json` at lock write time (informational). |
| `packages` | yes | Flat map keyed by **package name** (`@thonnas/…`). Sorted by key for stable diffs. |
| `packages[].version` | yes | Exact semver installed/tested. `lib ci` loads this version for libs only. |
| `packages[].package_type` | yes | `lib` \| `component` \| `module` from the **loaded tarball** at lock-write time. |
| `packages[].key` | yes | `getLibInstallKey` / component folder key / module `tm-` name. |
| `packages[].direct` | yes | `true` if it is a root `thonnas-package.json` dependency. |
| `packages[].dependencies` | no | Declared range map from that package’s manifest (peer checks + future `thonnas update`). |
| `packages[].resolved_one_of` | no | One-of choices recorded at authoring install. |
| `packages[].integrity` | no | Registry checksum when available. |
| `packages[].resolved` | no | Tarball URL when available. |

**Write policy:**

- `thonnas install` (no package args): **replace** `packages` with the full resolved graph for this run (drop entries no longer reachable so the lock cannot accumulate stale names).
- `thonnas install pkg [pkg…]`, `lib install [@pkg]`, `component install <pkg>`, `module install <pkg>`: **merge** that command’s resolved subgraph into `packages`; do not delete unrelated entries.
- Same helper for all of the above. Success-only, atomic write (temp + rename). Pretty-print JSON (`spaces: 2`).
- `--dry-run` / failed graph: **no write**.
- `lib ci`: **no write**.

**Stale-lock check (`lib ci`):** for each root dependency `name → range` in `thonnas-package.json`, `packages[name]` must exist and `semver.satisfies(lock.version, range)` must be true. Every `direct: true` lock package must appear on the root manifest. Do not require the reverse for transitives.

**`thonnas update` (follow-up, schema-ready):** re-resolve root ranges, rewrite the lock, then apply component/module patches and replace lib copies. Not implemented in this feature.

**Do not** reuse `.thonnas/installed-packages.json` as the lock. `lib ci` must not treat it as a pin.

---

## 7. Package-root discovery (shared helper)

New `findLibPackageRoot(searchRoot: string, key: string): Promise<{ packageRoot, layout, pkg }>` used by create, apply, and tests.

| `layout` | Path |
|----------|------|
| `flat` | `searchRoot/thonnas-package.json` |
| `libs` | `searchRoot/libs/{key}/thonnas-package.json` |
| `components` | `searchRoot/components/{key}/thonnas-package.json` |

Rules:

- Probe in that order.
- If `flat` exists and `package_type !== 'lib'` → hard error (do not hide a component repo behind a nested lib folder).
- If `flat` is absent, try `libs` then `components`.
- Matched manifest must pass `getLibInstallKey(pkg) === key`.
- `package_type` must be `lib`.

`--source` pointing at an inner package directory: if `searchRoot/thonnas-package.json` is a lib whose key matches, treat layout as `flat` with git root still being `getGitRoot`. Store `source` as the **git root** (so `--apply` can `git worktree add`), and `package_root` as the relative path from that root.

---

## 8. Failure modes

| Situation | Command | Exit | User-facing message (intent) |
|-----------|---------|------|------------------------------|
| No `thonnas-package.json` | `lib ci` / `lib install` | 1 | Same as `thonnas install`: run `thonnas init`. |
| Dependencies present, no `thonnas-package-lock.json` | `lib ci` | 1 | Missing lock. Run `thonnas install` or `thonnas lib install` on an authoring machine and commit the lock. `lib ci` will not resolve ranges. |
| Lock stale vs manifest | `lib ci` | 1 | Name the offending package. Do not repair. Do not float. |
| `lib ci` with a package argument | `lib ci @foo` | 1 | Usage: `thonnas lib ci` is project-wide. |
| Empty dependencies (and no lock / empty packages) | `lib ci` | 0 | No lib packages to materialize. |
| Lib’s component/module dep missing or wrong version on disk | `lib ci` | 1 | Name `name@version` (`package_type`); expected path; “run `thonnas lib install` / `thonnas install` on an authoring machine and commit that source.” |
| Lib tarball `package_type` does not match lock (`lib`) | `lib ci` | 1 | Do not copy into `.thonnas/libs/`. |
| Explicit package is not a lib | `lib install @thonnas/foo` | 1 | Tarball is `package_type=component`; not installing into `.thonnas/libs/`. To pull a component a lib needs, install the **lib** (or `thonnas component install`). |
| Registry / resolve failure | `lib install` / `lib ci` | 1 | Existing version-resolver errors. Fail the run. |
| Destination is symlink | `lib ci` / `lib install` | 0 for that lib | Skipping `architecture-thonnas`: dev-linked → target (not overwritten). Use `--replace-dev-link`. |
| `--replace-dev-link` on a real dir | both | copy as usual | Flag is a no-op unless dest is a link. |
| `--lib` missing / `--source` missing | dev-link create | 1 | Usage string. |
| Source path missing | dev-link | 1 | Existing `validateSourcePath`. |
| Source git dirty | create | 1 | Existing `ensureSourceRepoClean` text. |
| No lib manifest in worktree | create/apply | 1 (create) / warn+continue (apply) | List the three layouts tried. |
| Root manifest is not a lib | create | 1 | Include actual `package_type`. |
| Link path exists and is not a link | create | 1 | User must remove the published copy first. |
| `--apply` source missing | apply | warn+continue | Source must still be at the recorded path. |
| Unlink missing link | unlink | 1 | `removeDevLink` error. |
| `--delete-worktree` dirty | unlink | 1 | Do not remove worktree. |
| Project mode vs workspace | lib dev-link | n/a | **No mode error.** Component remains workspace-only. |
| Concurrent install | install / ci | lock error | Existing `.thonnas/.lock`. |
| db-migrate key missing under both trees | `thonnas db-migrate` | 1 | List both paths; suggest `thonnas lib ci` when the lock says the impl is a lib. |
| db-migrate found as lib (including junction/symlink) | `thonnas db-migrate` | 0 | Load handler from `.thonnas/libs/{key}`. |
| db-migrate found only as component | `thonnas db-migrate` | 0 | Existing path; workshop pin unchanged. |
| both component dir and lib dir exist | `thonnas db-migrate` | 0 | Use lib; warn that `components/{key}` was ignored. |

---

## 9. Example flows

### 9.1 Workshop — unchanged pin (component tarball)

```bash
# thonnas-package.json has "@thonnas/architecture-thonnas": "0.1.0"
# 0.1.0 tarball has package_type: component
thonnas install --yes
# still lands in components/architecture-thonnas/
# also writes/updates thonnas-package-lock.json with package_type: component for that pin
# commit the lock with the manifest
```

Routing uses the **loaded tarball**, not the name. Workshop pinned at `0.1.0` is unaffected until it bumps the version (or switches package name) to an artifact whose tarball is `package_type: lib`.

### 9.2 New lib that depends on infra (authoring)

```bash
# consuming project will depend on "@thonnas/architecture-thonnas": "^0.2.0"
# 0.2.0 tarball has package_type: lib and dependencies include @thonnas/infra-docker (component)

thonnas lib install @thonnas/architecture-thonnas
# copies lib → .thonnas/libs/architecture-thonnas/
# installs/patches infra-docker → components/infra-docker/
# writes thonnas-package.json + thonnas-package-lock.json
# commit ALL of: manifest, lock, and component source
```

```bash
# wrong: tarball is a component
thonnas lib install @thonnas/infra-docker
# fails (AC-IN-3 / US-2)
```

### 9.3 Maintainer loop

```bash
cd /code/baseline-cursor-v3   # or a customer project (project mode OK)
thonnas lib dev-link --lib architecture-thonnas --source ../arch-thonnas
thonnas ai sync
# edit files in ../worktrees/architecture-thonnas-<slug>
# consuming project sees them immediately via .thonnas/libs/architecture-thonnas
```

### 9.4 Deploy / CI (runbook)

```bash
# After clone: components/ and thonnas-package-lock.json are in git. Libs are not.
thonnas lib ci --yes
# wipes copied .thonnas/libs/* ; copies exact locked libs;
# does not patch components/; does not rewrite the lock;
# fails if a locked lib needs a component/module that is not in this clone
```

**Never** `thonnas install` or `thonnas lib install` on deploy: those apply component/module patches and/or re-resolve ranges.

### 9.5 Clone then re-link

```bash
git clone <consuming-app> && cd <consuming-app>
# lib-dev-links.json is committed; .thonnas/libs/ is empty
thonnas lib ci --yes
thonnas lib dev-link --apply
# source repo must still exist at the recorded relative path
```

### 9.6 db-migrate after `lib ci` (workshop vs lib)

```bash
# Workshop pin: dbmigrate-thonnas still a component
thonnas db-migrate
# loads components/dbmigrate-thonnas/ (unchanged)

# After the package is published as a lib and materialized:
thonnas lib ci --yes
thonnas db-migrate
# loads .thonnas/libs/dbmigrate-thonnas/ (follows a junction if dev-linked)
```

---

## 10. Docs and help (US-5)

Implementation will update (not in this design-only drop beyond this file):

- Commander: `lib ci` help = clean install from lock; `lib install [package]` = full graph authoring. Do **not** describe no-arg `lib install` as CI restore.
- `thonnas lib --help`: list `ci`, `install`, `dev-link`, `dev-unlink`.
- Docusaurus `modules/thonnas-docs/docs/cli/commands/lib.md`: `ci` vs `install`, lockfile, full-graph deps, dev-link, unlink, flags, deploy vs authoring.
- Docusaurus `modules/thonnas-docs/docs/concepts/libs.md`: libs as replaceable `node_modules`-like trees; may depend on components/modules; not AI starting points; not module **hosts**; overlay for new strategies; commit `thonnas-package-lock.json`.

**Runbook line to put in both docs:**

> Deploy / CI: `thonnas lib ci` (requires a committed `thonnas-package-lock.json` and committed component/module source the libs need). Authoring a lib and pulling infra it depends on: `thonnas lib install`. Whole-project authoring: `thonnas install`.

---

## 11. Follow-ups (explicitly not this implementation)

| Item | Why `lib ci` / `lib install` / dev-link is not enough |
|------|------------------------------------------|
| **Other CLI handlers** | Config / infra / similar registries that hardcode `components/` need the same dual lookup. **db-migrate is in this feature** (§3.6); do not expand the rest here. |
| **Component `require('@thonnas/…')`** | AI-provider hook exists. Nest/Go/Dart runtime resolve from `.thonnas/libs/` is a separate packaging task. |
| **`project/strategies` overlay** | `thonnas ai sync` already aggregates `project/` last (`rulesync-aggregator` adds `projectRoot/project`). Catalog-lib authors must not edit installed lib strategy files; consumers add overlays under `project/docs/rules/strategies/` (or `project/.rulesync`). No new CLI merge hook in this task. |
| **`thonnas update`** | Re-resolve manifest ranges, rewrite `thonnas-package-lock.json`, then patch components/modules and replace lib copies. Lock schema in §6.1 is the prerequisite; the command is not this feature. |
| **Drop `installed-packages.json`** | Dual-write for compatibility. Later: gitignore it and read skip-state from disk + lock only. |
| **Baseline package conversion** | Moving `architecture-thonnas` / `pm-thonnas` / `dbmigrate-thonnas` out of the monorepo is package-author work. |
| **`thonnas lib dev-link-status`** | Not required; component has it. Can reuse worktree status helpers later. |

---

## 12. Implementation sketch (for the coding follow-up)

Suggested file touch list (refine at `/plan-tasks`):

| File | Change |
|------|--------|
| `src/bin/thonnas.ts` | `lib install [package]`; register `lib ci` (+ `clean-install` alias); `lib dev-link` / `lib dev-unlink` + flags |
| `src/commands/install.ts` | After successful graph, `writeThonnasPackageLock` **replace** |
| `src/commands/component/install.ts` | After successful graph, **merge** lock (do not skip) |
| `src/commands/module/install.ts` | After successful graph, **merge** lock (do not skip) |
| `src/commands/lib/install.ts` | Full graph; no-arg = all declared libs; `requiresCleanGit: true`; JSON includes components/modules; **merge** lock |
| `src/commands/lib/ci.ts` | **new** — lock validate, peer check, wipe copies, copy locked libs, **no** lock/manifest writes |
| `src/lib/package-lock.ts` | **new** load/save/validate/merge/replace helpers — **only** lock I/O |
| `src/lib/lib-installer.ts` | `lstat` guard; `InstallLoadedLibOptions.replaceDevLink`; same guard in `installLibDependencies` |
| `src/commands/lib/dev-link.ts` | **new** |
| `src/commands/lib/dev-unlink.ts` | **new** |
| `src/lib/lib-package-root.ts` | **new** `findLibPackageRoot` |
| `src/lib/lib-dev-links-file.ts` | **new** |
| `src/lib/dev-links-constants.ts` | `LIB_DEV_LINKS_FILENAME` |
| `src/lib/dev-link-worktree.ts` | No behavior change required if create/list/apply pass lib key into existing name helpers. |
| `src/lib/dbmigrate-handler-registry.ts` | `resolveImplementationDir`: `.thonnas/libs/{key}` then `components/{key}`; follow dir links; warn if both exist |
| Docusaurus lib.md / libs.md | US-5 |

Share `createDevLink` / `removeDevLink` / `isSymlink` / worktree create helpers. Do not change component or module **dev-link** command semantics. Reuse existing component/module **install** pipelines from `lib install`.

---

## 13. Test plan and AC mapping

### 13.1 Unit

| Case | Maps to | Notes |
|------|---------|--------|
| `thonnas install` (no args) writes lock with all installed types | AC-LOCK-1 |
| `thonnas component install` merges component subgraph into lock | AC-LOCK-2 |
| `thonnas module install` merges module subgraph into lock | AC-LOCK-3 |
| `thonnas lib install @lib` (lib depends on component) lock contains both | AC-LOCK-4 |
| `thonnas lib ci` lock bytes unchanged | AC-LOCK-5 |
| `--dry-run` / failed install does not write lock | AC-LOCK-6 |
| `lib ci` wipes copied lib dirs then copies exact lock versions | AC-CI-1 | Real temp `.thonnas/libs`. |
| `lib ci` does not write `thonnas-package.json` or lock | AC-CI-2 | mtime / content snapshot. |
| Missing lock with non-empty manifest → fail | AC-CI-6 | Do not call `VersionResolver`. |
| Stale lock (range no longer satisfied) → fail; no repair | AC-CI-3 | Do not install newest-in-range. |
| `lib ci` does not call patch applier / does not write `components/` | AC-CI-4 | Assert no `PatchApplier`. |
| Missing component/module peer → fail and name it | AC-CI-5 | |
| Peer present at locked version → `lib ci` succeeds | AC-CI-5 | |
| `lib ci @pkg` → usage error | §3.9 | |
| `--json` / `--yes` on `lib ci` | AC-CI-7 | |
| `lib install @lib` installs lib **and** component/module deps via existing pipelines | AC-IN-1 | Mock graph with mixed types. |
| `lib install @lib` records new packages on manifest and lock | AC-IN-2 | |
| `lib install @component` (tarball component) throws; dest not created under libs | AC-IN-3, AC-2.3 | Extends existing `rejects non-lib packages`. |
| No-arg `lib install` installs declared libs + their non-lib graph; skips root components not reached | §3.9 | |
| `requiresCleanGit` true on `lib install`, false on `lib ci` | §4.1 / §4.2 | Assert `runPreflightChecks`. |
| Routing uses tarball `package_type` | AC-2.1, AC-2.2 | Same name, different types → different dest. |
| `findLibPackageRoot`: flat / `libs/key` / `components/key` | AC-3.3 | |
| Flat root that is `package_type: component` fails (no fall-through) | AC-3.3 | |
| `lstat` symlink → `installLoadedLib` / `lib ci` wipe do **not** `fs.remove` the link target | AC-4.1, AC-4.2, AC-4.4 | Real temp dir + `fs.symlink`/`junction`. |
| `--replace-dev-link` unlinks then copies (`ci` and `install`) | AC-4.3 | |
| `installLibDependencies` same symlink guard | AC-4.1 | |
| `getLibInstallKey` used for dest and `--lib` | §3.5 | |
| `discoverLibs` lists a symlink/junction child | AC-3.5 | **Real fs**. |
| `DbMigrateHandlerRegistry` loads from `.thonnas/libs/{key}` when `components/{key}` is absent | §3.6 | |
| `DbMigrateHandlerRegistry` still loads from `components/{key}` when no lib dir | §3.6 | |
| Both dirs present → lib wins + warning | §3.6 | |
| Lib dest is a symlink/junction → handler still loads | §3.6, AC-3.5 | |
| Neither dir → error names both paths | §3.6 | |
| `filterDependenciesForPackageType` keeps component deps of a lib | §3.7 | Regression vs today’s skip. |

### 13.2 Integration

| Case | Maps to |
|------|---------|
| `lib ci` does not create/change `components/` files and does not change the lock | AC-CI-2, AC-CI-4 |
| `lib ci` copies the locked lib version even if a newer version exists in the registry | AC-CI-1 |
| `lib ci` fails when lib depends on a component not on disk | AC-CI-5 |
| `lib install @lib` creates files under `components/` for a component dep | AC-IN-1 |
| Transitive lib deps are siblings under `.thonnas/libs/`, not nested `node_modules` | graph |
| `lib dev-link` then `discoverLibs` returns the linked key | AC-3.5, AC-3.1 |
| `--list` shows key, source, worktree, branch, healthy | AC-3.6 |
| `--apply` recreates the link from state | AC-3.7 |
| `dev-unlink` removes link, keeps worktree | AC-3.8 |
| `--delete-worktree` removes worktree when clean | AC-3.8 |
| Works with `THONNAS_MODE=project` (no ModeError) | AC-3.9 |
| Windows: junction; Unix: dir symlink | AC-3.4 |
| After `lib ci`, `DbMigrateHandlerRegistry.getHandler()` succeeds from `.thonnas/libs/dbmigrate-thonnas` | §3.6 |

### 13.3 Regression

| Case | Maps to |
|------|---------|
| Existing `lib-install-order` tests still pass for lib-only graphs | prompt regression |
| `thonnas install` still routes libs without treating a lib tarball as a component | existing install tests + US-2 |
| Explicit `thonnas lib install @pkg` still requires a **lib** tarball | AC-IN-3 |
| Help text / docs say **`lib ci`** for deploy, **`lib install`** for authoring | AC-5.1–5.3 |

### 13.4 Deferrals (not tested in this feature)

| AC / topic | Deferral |
|------------|----------|
| Nest/Go/Dart `require` from libs | Follow-up |
| Overlay merge beyond existing `ai sync` project sources | Follow-up |
| `thonnas update` command | Follow-up — lock schema is tested; updater is not |
| Component/module **dev-link** behavior changes | Out of scope |

---

## 14. Deliverable checklist (this document)

- [x] Design doc at `components/cli-node-thonnas-cli/docs/design/lib-install-restore-and-dev-link.md`
- [x] CLI surface: `lib ci`, full-graph `lib install [@pkg]`, `lib dev-link` / `dev-unlink` (no lib-only no-arg restore)
- [x] Sequence diagrams: `lib ci`; full-graph `lib install`; dev-link create; install-vs-link conflict
- [x] State file schema (lib-dev-links)
- [x] Lockfile schema (`thonnas-package-lock.json`) plus write contract: `install`, `component install`, `module install`, `lib install` (all aliases / package-arg variants) share one helper; `lib ci` never writes
- [x] US-1b ACs (`lib ci`) and US-1c ACs (`lib install` full graph)
- [x] db-migrate handler lookup from `components/` **and** `.thonnas/libs/`
- [x] Failure modes table
- [x] Mapping of each AC to a planned test or explicit deferral
- [x] Docs runbook: deploy = `thonnas lib ci`; authoring = `thonnas lib install`
- [x] Follow-ups: other CLI handlers, component `require` from libs, `project/strategies` overlay, `thonnas update`

Implementation is a separate request.

