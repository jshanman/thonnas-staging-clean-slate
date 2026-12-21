---
root: false
targets: ["*"]
globs:
  - "components/web-angular/**"
---

# web-angular--tm-user

User management module for Angular. Handles profile display, user settings, and admin user management UI.

**Root:** `components/web-angular/src/app/modules/tm-user`

**Strategies:** `ui.angular`, `ui.reactive`, `ui.components`

## Lifecycle Context
- **Requirements:** [review](../../../../../../sdlc/planning.requirements.review.md)
- **Architecture:** [draft](../../../../../../sdlc/planning.architecture.draft.md) | [review](../../../../../../sdlc/planning.architecture.review.md)
- **Tasks:** [draft](../../../../../../sdlc/planning.tasks.draft.md) | [review](../../../../../../sdlc/planning.tasks.review.md)
- **Coding:** [draft](../../../../../../sdlc/coding.draft.md) | [review](../../../../../../sdlc/coding.review.md) | [verify](../../../../../../sdlc/coding.verify.md)

## Bootstrap + Example UI Convention

`tm-user` owns durable auth and profile UI under `auth/` and `pages/`. Starter
showcase UI lives under `example-ui/` and is registered through
`ExampleUiCatalogService` from `bootstrap/tm-user.bootstrap.ts`.

Playwright E2E specs for auth, profile, welcome, registration, login, logout,
and password reset live under `e2e/` with module-local fixtures and helpers.

Routes must be registered through `RouteRegistryService`; do not add `tm-user`
routes, providers, or cards to shell files. Cross-module imports require a
declared `thonnas-package.json` dependency or optional dependency.

