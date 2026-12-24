---
root: false
targets: ["*"]
globs:
  - "components/web-angular/**"
---

# web-angular

Angular 17 web application with authentication, feature flags, error reporting, and MQTT real-time updates. SPAs, dashboards, and collaborative apps.

**Root:** `components/web-angular`

**Strategies:**
- [`ui.angular`](../../docs/rules/strategies/web-angular--ui.angular.md) - Angular patterns
- [`ui.notifications`](../../docs/rules/strategies/web-angular--ui.notifications.md) - UI notification contracts
- [`ui.reactive`](../../docs/rules/strategies/web-angular--ui.reactive.md) - Reactive programming
- [`ui.state-management.rxjs`](../../docs/rules/strategies/web-angular--ui.state-management.rxjs.md) - RxJS state
- [`comms.http.rest`](../../docs/rules/strategies/web-angular--comms.http.rest.md) - REST communication
- [`config.env`](../../docs/rules/strategies/web-angular--config.env.md) - Environment config
- [`observe.error-reporting.client`](../../docs/rules/strategies/web-angular--observe.error-reporting.client.md) - Error tracking

## Lifecycle Context
- **Requirements:** [review](../../sdlc/planning.requirements.review.md)
- **Architecture:** [draft](../../sdlc/planning.architecture.draft.md) | [review](../../sdlc/planning.architecture.review.md)
- **Tasks:** [draft](../../sdlc/planning.tasks.draft.md) | [review](../../sdlc/planning.tasks.review.md)
- **Coding:** [draft](../../sdlc/coding.draft.md) | [review](../../sdlc/coding.review.md) | [verify](../../sdlc/coding.verify.md)

## Module-Agnostic Shell Direction

The `web-angular-refactor` feature keeps business pages and module-specific UI
inside module-owned folders. New shell code must not add business or
module-specific behavior. Keep `tm-*` references inside `src/app/modules/<module>/`
or in the CLI-managed `src/app/bootstrap/installed-modules.ts` wiring manifest
only.

## Example UI Namespace

Starter showcase UI lives under `src/app/example-ui/**`. Module-owned showcase
pages and launcher entries live under `src/app/modules/<module>/example-ui/**`.
Use `ExampleUiCatalogService` and `ExampleUiCatalogEntry` for that removable
starter surface.

Do not place starter showcase catalog code in `common/services`, and do not use
`ModuleCatalog*` or `module-catalog.*` names. Production apps generated from the
starter should delete or replace `example-ui/` before launch without disturbing
durable module routes, providers, or extraction contracts.

