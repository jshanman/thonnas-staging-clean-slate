# Module Wiring Guide for web-angular

This guide describes the standalone component wiring model for `web-angular`.
The component uses Angular standalone APIs plus Thonnas bootstrap files.

## Component Information

- **Component:** `web-angular`
- **Framework:** Angular standalone components
- **Module path:** `src/app/modules/`
- **CLI-managed wiring file:** `src/app/bootstrap/installed-modules.ts`
- **Runtime registries:** `RouteRegistryService` and `ExampleUiCatalogService`
- **Starter showcase UI:** `src/app/example-ui/`

## Shell Boundary

The shell must be module-agnostic. Files under `src/app/` that are not inside
`src/app/modules/` must not import concrete `modules/tm-*` paths, render
module-specific UI, or branch on module-specific state.

The only exception is `src/app/bootstrap/installed-modules.ts`. It is a
CLI-managed manifest with static side-effect imports for installed modules and
shell bootstrap files:

```typescript
// CLI-managed: installed module side-effect imports.
// Edit via thonnas module install/uninstall only.
import '../example-ui/launcher/launcher-route.bootstrap';
```

In this standalone component extract, the stripped module imports are absent.

## Example UI Namespace

The starter launcher and its catalog service live under `src/app/example-ui/`.
Module-owned showcase pages and launcher entries live under
`src/app/modules/<module>/example-ui/`.

This namespace is intentionally removable. Production applications generated
from the starter can delete or replace `src/app/example-ui/**` without removing
durable routes, providers, or package metadata.

## Module Bootstrap

Each installed module owns a bootstrap file:

```text
src/app/modules/<module>/bootstrap/<module>.bootstrap.ts
```

Each module's `index.ts` imports its bootstrap file for side effects. Bootstrap
files register:

- routes via `RouteRegistryService.registerRoutes(...)`
- starter showcase entries via `ExampleUiCatalogService.register(...)`
- module-owned providers such as interceptors, error handlers, or outlets

## Route Registration

`app.routes.ts` delegates to `collectModuleRoutes()`. The shell owns the
launcher root route and catch-all route through the launcher bootstrap. Modules
own their own route paths and priorities.

## Example UI Registration

Modules publish starter launcher metadata by registering an
`ExampleUiCatalogEntry` from `src/app/example-ui`:

```typescript
{
  id: 'tm-example',
  label: 'Example',
  description: 'Demonstrates the example module.',
  landingPath: '/tm-example',
  priority: 70
}
```

The launcher reads `ExampleUiCatalogService.getEntries()` and renders generic
cards. It never names a concrete installed module id.

## Wiring Examples

#### Input

```json
{
  "module": {
    "key": "tm-example",
    "route": "/tm-example",
    "bootstrap": "src/app/modules/tm-example/bootstrap/tm-example.bootstrap.ts"
  }
}
```

#### Output

```typescript
// CLI-managed: installed module side-effect imports.
// Edit via thonnas module install/uninstall only.
import '../modules/tm-example';
```

## Unwiring Examples

#### Input

```json
{
  "module": {
    "key": "tm-example",
    "bootstrap": "src/app/modules/tm-example/bootstrap/tm-example.bootstrap.ts"
  }
}
```

#### Output

```typescript
// CLI-managed: installed module side-effect imports.
// Edit via thonnas module install/uninstall only.
```

## Extraction Contract

`thonnas component extract` depends on these invariants:

1. Shell files are module-agnostic and copied unchanged.
2. Module-owned files live under `src/app/modules/<module>/`.
3. `installed-modules.ts` is the only shell file filtered during extraction.
4. Module dependencies are declared in each module's `thonnas-package.json`.
5. Cross-module imports use public module barrels instead of internals.

## Validation Commands

Run these commands from `components/web-angular` before publishing or tagging a
component change:

```bash
npm run lint:shell
npm run lint:modules
npm run validate:extractions
```

`lint:shell` enforces that shell files outside `src/app/modules/` do not import
or name concrete `tm-*` modules. `lint:modules` enforces that cross-module
imports are backed by direct or optional dependencies in the importing module's
`thonnas-package.json`.

## Production Removal Guidance

The starter showcase surface consists of:

- `src/app/example-ui/**`
- `src/app/modules/<module>/example-ui/**`
- `thonnas.example_ui` metadata
- `ExampleUiCatalogService.register(...)` calls in module bootstrap files

Removing this starter surface must not remove durable module routes, providers,
package metadata, or module dependency declarations.

