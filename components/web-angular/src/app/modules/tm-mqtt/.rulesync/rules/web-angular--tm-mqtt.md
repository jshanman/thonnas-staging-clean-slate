---
root: false
targets: ["*"]
globs:
  - "components/web-angular/src/app/modules/tm-mqtt/**"
---

# web-angular tm-mqtt

`tm-mqtt` owns MQTT connection state, event streams, message models, and starter
MQTT example UI.

## Bootstrap + Example UI Convention

Durable MQTT services and models live under this module. Starter showcase UI
lives under `example-ui/` and is registered through `ExampleUiCatalogService`
from `bootstrap/tm-mqtt.bootstrap.ts`.

Playwright E2E specs for MQTT-only browser behavior live under `e2e/` with
module-local fixtures when needed.

Routes must be registered through `RouteRegistryService`; do not add `tm-mqtt`
routes, providers, or cards to shell files. Cross-module imports require a
declared `thonnas-package.json` dependency or optional dependency.

