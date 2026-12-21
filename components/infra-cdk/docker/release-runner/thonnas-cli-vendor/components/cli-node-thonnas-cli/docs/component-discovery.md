# Component discovery (run default scope, --component)

`thonnas run` (no `--component`) discovers **all** root, component, and module `thonnas-package.json` files. `thonnas run <script> --component <name>` (and optional `--module`) uses **component discovery** to resolve that single package.

## Where the list comes from

The list is produced by **`discoverComponents(projectRoot)`** in `src/lib/discovery.ts`:

1. **Project root** is resolved from the current working directory via `findThonnasProjectRoot(process.cwd())` (walk up until a directory has both `.thonnas` and `components/`).
2. It reads **`projectRoot/components/`** and treats each **directory** (or symlink to a directory) as a potential component.
3. For each subdirectory (e.g. `components/architecture-thonnas`), it looks for **`thonnas-package.json`** in that folder.
4. If the file exists, it **parses** it with `PackageParser.parseThonnasPackage(packagePath)` in **strict** mode.
5. If parsing **succeeds** and `thonnas.package_type === 'component'`, the component is added to the list (using `pkg.name`, e.g. `@thonnas/architecture-thonnas`).
6. If parsing **throws** (validation or schema error), the error is only logged with `Logger.debug` and that folder is **skipped** — it does not appear in the "Available" list.

So if `components/architecture-thonnas` exists but **architecture-thonnas is not in the list**, the folder is being skipped because either:

- There is no **`components/architecture-thonnas/thonnas-package.json`**, or  
- That file exists but **parsing failed** (schema or strict rules). You won’t see the error unless you run with **`--debug`**.

## Requirements for a folder to count as a component

A directory under `components/` is included in the list only if all of the following hold:

| Requirement | Where enforced | What to do |
|-------------|----------------|------------|
| **Directory** | `discovery.ts` | Entry must be a directory (or symlink to a directory). Hidden dirs (name starting with `.`) and `node_modules` are skipped. |
| **`thonnas-package.json` exists** | `discovery.ts` | Must have `components/<name>/thonnas-package.json`. |
| **Valid JSON and schema** | `PackageParser` | Root must have `name` and `thonnas`. `thonnas.package_type` must be one of `project`, `component`, `module`. |
| **Strict rule: package name** | `PackageParser.validatePackageRules` | **`name`** must match `^@[a-zA-Z0-9-_]+/[a-zA-Z0-9-_]+$` (e.g. `@thonnas/architecture-thonnas`). Plain names like `architecture-thonnas` are **rejected**. |
| **Strict rule: version** | `PackageParser.validatePackageRules` | **`version`** must be valid semver (e.g. `1.0.0`). |
| **`package_type: 'component'`** | `discovery.ts` | After a successful parse, the component is only added if `pkg.thonnas.package_type === 'component'`. |

So for **`components/architecture-thonnas`** to appear in the list and work with `--component architecture-thonnas`:

1. Create **`components/architecture-thonnas/thonnas-package.json`** (if missing).
2. Set **`"name": "@thonnas/architecture-thonnas"`** (or another `@scope/name`). Do **not** use `"name": "architecture-thonnas"`.
3. Set **`"version": "1.0.0"`** (or any valid semver).
4. Set **`"thonnas": { "package_type": "component", ... }`**.

Example minimal `components/architecture-thonnas/thonnas-package.json`:

```json
{
  "name": "@thonnas/architecture-thonnas",
  "version": "1.0.0",
  "thonnas": {
    "package_type": "component"
  },
  "scripts": {
    "rules:generate": "node scripts/generate-rules.js"
  }
}
```

## Seeing why a component was skipped

If the folder and file exist but the component still doesn’t appear in "Available", run with **`--debug`** to see the parse error:

```bash
thonnas run rules:generate --component architecture-thonnas --debug
```

You should see a `[DEBUG]` line such as:

`Failed to parse package at .../components/architecture-thonnas/thonnas-package.json: Invalid package name: architecture-thonnas (must start with @ and contain only alphanumeric, -, /, _)`

That tells you which rule to fix (e.g. change `name` to `@thonnas/architecture-thonnas`).

