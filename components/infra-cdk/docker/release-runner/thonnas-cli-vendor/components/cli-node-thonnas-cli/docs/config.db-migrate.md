# Strategy: `config.db-migrate`

Use this when working with DB migrations across components/modules.

## What it is
- A config-thonnas strategy for discovering and executing DB migrations defined in `thonnas-db.json` (component- and module-level).
- CLI entrypoint: `thonnas config db-migrate` (delegated via `cli-node-thonnas-cli` to config-thonnas handlers).

## How to use
- Define migration entries in `thonnas-db.json` with:
  - `db_component_key` (e.g., dbt-postgres, dbt-mongo, dba-*)
  - `component_key` or `module_path`
  - `migration_root`
  - runner command/template (sql/sh/js), env inputs, order, optional init command/flag.
- The generator crawls component + module paths to collect `thonnas-infra.json` and `thonnas-db.json` entries.
- Run: `thonnas config db-migrate --env <env>` to materialize/resolved values, build a per-db plan, and execute migrations in order.

## Notes
- Resolution uses `thonnas-config`/`thonnas-secrets` for endpoints and credentials.
- Works with mixed db types as long as the runner template is provided.
- For changes to migration registration or execution, read this doc before editing generators or CLI handlers.


