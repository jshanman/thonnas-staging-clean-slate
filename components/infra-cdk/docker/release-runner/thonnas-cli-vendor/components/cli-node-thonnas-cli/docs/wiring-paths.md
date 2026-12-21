# Wiring paths resolver and contamination scan

The Thonnas CLI resolves **effective wiring paths** from each component's
`thonnas-package.json` so extract, module install, and validation agree on which
files may contain inline `tm-*` references during monorepo development.

Schema source of truth (monorepo):
[`components/architecture-thonnas/schemas/thonnas-package.component.schema.json`](../../architecture-thonnas/schemas/thonnas-package.component.schema.json)

## Metadata

| Field | Purpose |
|-------|---------|
| `thonnas.wiring_file` | Primary wiring entry (always included when set) |
| `thonnas.wiring_globs` | Additional globs relative to the component root |
| `thonnas.module_path` | Directory for installed modules (`internal/modules/`, etc.) |

## Effective wiring set

Union of:

1. `wiring_file` (when set)
2. Each path matched by `wiring_globs` (via `fast-glob`)
3. **Default globs** (only when `wiring_globs` is **absent**) — Thonnas ecosystem
   backward-compat **path conventions**, not language detection. Components with
   different layouts should set explicit `wiring_globs`:

```
{wiring_file}                           // if set
**/installed-modules.ts
**/imports_wiring.go
**/*_wiring_*.{go,ts,tsx,js,mjs,cjs}
**/*.wiring.{go,ts,tsx,js,mjs,cjs}
```

Paths are component-root-relative with forward slashes.

## Non-wiring denylist

These paths are **never** inline-extract TASK targets and fail contamination
scan if they contain `tm-*` on non-comment lines. The denylist is also
Thonnas-ecosystem path conventions; extend via component metadata as the schema
evolves.

```
scripts/env-layer-generator.*
scripts/aggregate-configs.*
**/generated/**
config/*.thonnas-config.json
internal/config/generated.*
**/wiring_hook.go
```

Paths under `{module_path}/tm-*` are removed on component extract (not wiring).

## Contamination scan

`scanModuleContamination` walks component sources (respecting `.gitignore` /
`.thonnas-ignore`) and runs a **language-agnostic text scan** for bounded `tm-*`
tokens (`tm-user`, `@thonnas/tm-user`, `/modules/tm-user`, etc.).

Whole lines that look like comments (`//`, `#`, `*`, `/*`) are skipped. This is
not a parser — inline comments on code lines are still scanned, and some
comment styles (HTML, `--`, etc.) are not skipped.

| Mode | Behavior |
|------|----------|
| Default (`requireCleanWiring: false`) | Wiring files may contain `tm-*`; non-wiring files may not |
| Strict (`requireCleanWiring: true`) | Wiring files must also be clean (post-extract Pass B) |

Failure message prefix:

```
EXTRACTION FAILED: non-wiring module contamination
```

## Commands

| Command | Wiring integration |
|---------|-------------------|
| `thonnas component extract` | Pre-extract contamination scan; inline TASKS only for effective wiring paths |
| `thonnas module extract` | Filters discovered wiring files; pre-extract contamination scan |
| `thonnas module install` | Resolves wiring paths for metadata; applies **manifest patches only** (no synthesized wiring edits) |
| `thonnas component validate [path]` | Reports contamination hits; `--strict` for pre-publish; exit code 1 on failure |

### Examples

```bash
# Dev monorepo check (non-wiring files must be clean)
thonnas component validate components/api-go

# Pre-publish / post-extract Pass B
thonnas component validate components/api-go --strict

thonnas component validate components/api-go --json
```

## Implementation

| Module | Role |
|--------|------|
| `src/lib/resolve-effective-wiring-paths.ts` | Resolver + `isWiringPath` / denylist helpers |
| `src/lib/scan-module-contamination.ts` | Contamination scan + workspace referencing-file filter |

## api-go reference

| Path | Class |
|------|-------|
| `internal/app/modules.go` | Wiring |
| `internal/common/thonnas/imports_wiring.go` | Wiring |
| `internal/common/thonnas/**/wiring_hook.go` | Non-wiring |
| `scripts/env-layer-generator.go` | Non-wiring |
| `scripts/aggregate-configs.go` | Non-wiring |
| `internal/modules/tm-*/**` | Deleted on extract |

