# Built-in provider "config-thonnas"

Config is inlined in the CLI. Components that import from provider `config-thonnas` (e.g. `{ "name": "THONNAS_ENV", "provider": { "key": "config-thonnas" } }`) are supported by a **built-in provider**: the CLI resolves these imports without a separate config-thonnas component.

## Supported exports

| Export name | Source | Notes |
|-------------|--------|--------|
| **THONNAS_ENV** | Current resolution env | Value is the environment being resolved (e.g. `development`, `beta`). |
| **ENV_ORDER** | Built-in default | JSON array `["development","beta","production"]`. Used for config setup "copy from" order; may be moved to `.thonnas/preferences.json` later. |
| **THONNAS_PROJECT_NAME** | `project/config.json` or root `thonnas-package.json` `name` | Project-level name; can be set in `project/config.json` default/env or comes from root package name. |
| **THONNAS_INSTALL_URL** | Root `thonnas-config.json` → `config.<env>.install_url` or `config.default.install_url`; else default URL. **Override:** `process.env.THONNAS_INSTALL_URL`. |

## Migration from standalone config-thonnas

- **No component needed:** You do not need a `components/config-thonnas` directory. Imports with `provider: { key: 'config-thonnas' }` resolve against the built-in provider.
- **THONNAS_ENV:** If you prefer this to come from another component (e.g. infra-docker), you can change the import to use that provider; the built-in still supplies it if you keep `config-thonnas`.
- **ENV_ORDER:** Currently a fixed default. A future change may read it from `project/preferences/thonnas-cli.json` (e.g. `envOrder`) for the config setup "copy from" order.
- **THONNAS_PROJECT_NAME:** Prefer setting it in `project/config.json` (default or per-env). Init could generate `project/thonnas-config.json` or extend project config for project-level vars later.
- **THONNAS_INSTALL_URL:** Resolved from the project root `thonnas-config.json` (`config.default.install_url`, `config.development.install_url`, etc.). Env var `THONNAS_INSTALL_URL` overrides. Default: `https://thonnas.parfiamlabs.com/install-beta`.

## Removing imports

If a component does not need a var (e.g. dbt-mongo does not need the config-thonnas import), remove that entry from the component’s `thonnas-config.json` or `thonnas-secrets.json` imports.

