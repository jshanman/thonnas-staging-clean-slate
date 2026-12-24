# Module Bootstrap Convention

`web-angular` modules register application contributions from their own module folders.
The shell stays module-agnostic and learns about installed modules only through
runtime registries populated at startup.

## Bootstrap File

Each `tm-*` module owns a bootstrap file:

```text
src/app/modules/<module>/bootstrap/<module>.bootstrap.ts
```

The file exports a `providedIn: 'root'` injectable class. Later refactor phases
will use that class to register:

- module-owned routes through `RouteRegistryService.registerRoutes(...)`
- optional starter showcase metadata through `ExampleUiCatalogService.register(...)`
- module-owned providers, interceptors, outlets, and initialization hooks

Phase 1 creates placeholder bootstrap classes only. Placeholders must compile
and must not register routes or example UI entries until the module's migration
phase owns the behavior. Example UI registration is removable starter wiring;
durable module routes and providers must not depend on it.

## Index Side Effect

Each module's `index.ts` imports its bootstrap file for side effects:

```typescript
import './bootstrap/<module>.bootstrap';
```

This keeps the public module barrel as the single import target for wiring files.
Future phases must ensure bootstrap classes are explicitly instantiated or
otherwise triggered; importing a file alone does not construct a `providedIn:
'root'` service.

## Shell Boundary

Only `src/app/bootstrap/installed-modules.ts` may name installed module ids from
the shell side. All other shell files must remain free of `tm-*` imports and
module-specific conditionals.

## Example UI Boundary

Starter showcase code lives under `src/app/example-ui/**` and module-owned
showcase pages/entries live under `src/app/modules/<module>/example-ui/**`.
Production apps generated from the starter should delete or replace that
showcase UI before launch without disturbing module providers or routes.

