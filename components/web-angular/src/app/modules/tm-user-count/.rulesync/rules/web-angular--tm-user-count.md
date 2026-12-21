---
root: false
targets: ["*"]
globs:
  - "components/web-angular/**"
---

# web-angular--tm-user-count

Real-time user count display for Angular. Shows active users via WebSocket/MQTT subscription.

**Root:** `components/web-angular/src/app/modules/tm-user-count`

**Strategies:** `client-message-push`, `ui.reactive`

## Lifecycle Context
- **Requirements:** [review](../../../../../../docs/thonnas-prompts/planning.requirements.review.md)
- **Architecture:** [draft](../../../../../../docs/thonnas-prompts/planning.architecture.draft.md) | [review](../../../../../../docs/thonnas-prompts/planning.architecture.review.md)
- **Tasks:** [draft](../../../../../../docs/thonnas-prompts/planning.tasks.draft.md) | [review](../../../../../../docs/thonnas-prompts/planning.tasks.review.md)
- **Coding:** [draft](../../../../../../docs/thonnas-prompts/coding.draft.md) | [review](../../../../../../docs/thonnas-prompts/coding.review.md) | [verify](../../../../../../docs/thonnas-prompts/coding.verify.md)

## Bootstrap + Example UI Convention

`tm-user-count` owns durable presence widgets and user-count services inside this
module. Starter showcase UI lives under `example-ui/` and is registered through
`ExampleUiCatalogService` from `bootstrap/tm-user-count.bootstrap.ts`.

Playwright E2E specs for user-count behavior live under `e2e/` with
module-local fixtures. Do not import `tm-user` e2e helpers for auth setup.

Routes must be registered through `RouteRegistryService`; do not add
`tm-user-count` routes, providers, or cards to shell files. Cross-module imports
require a declared `thonnas-package.json` dependency or optional dependency.

