## 0.1.32

- Republishes the fixes originally intended as 0.1.31. The registry's actual `0.1.31` was packed
  from the `thonnas-marketplace` project's own divergent checkout of this component (its pre-refactor
  `tm-ecommerce` content baked in, including a `tm-events-rabbitmq` module and `entitlements/`,
  `gates/`, `orders/`, `subscriptions/` directories under `src/modules/tm-ecommerce/` that this
  component stopped shipping back in the "stop baking tm-ecommerce into this component" refactor),
  not from this repo. That artifact conflicts with a real `@thonnas/tm-ecommerce` module install, so
  `0.1.31` is not safe to install and should not be used; install `0.1.32` or later instead. No
  functional change from what follows below versus the intended 0.1.31.
- The Docker build copes with an arch-thonnas upgrade: the contracts lib's version directory is no longer hardcoded. The build takes the one version directory the installed lib holds and stops with a clear message if there is more than one (a second would be merged silently).
- The Docker build strips Windows line endings from `docker-entrypoint.sh` before making it executable, so a checkout with `core.autocrlf=true` no longer breaks the shebang.
- With a Redis URL (outside tests), Medusa's event bus and workflow locks run on Redis, so events survive a restart and a lock holds across containers. Without one, Medusa keeps its in-memory defaults.
- The Store, Admin and Auth CORS settings fall back to the exported `API_MEDUSA_STORE_CORS`, `API_MEDUSA_ADMIN_CORS` and `API_MEDUSA_AUTH_CORS` when the cloned values are empty (`config resolve` runs the clone before the export is written), so a browser call to the Store API is no longer refused.
- `copy-compiled-js-to-src` no longer copies compiled `.js` next to the `.ts` in a module's `models/` and `migrations/` folders. Medusa loads every file there, so the copy registered each data model twice and the app would not boot.
- Integration tests compose their Postgres credentials from the `SECRET__DBT_POSTGRES_*` values, like the entrypoint does, so they run in the container without extra setup.
- CI runs the unit tests before the integration test and installs before the build.

