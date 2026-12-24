# Config secrets: contributed backends

Config is inlined in the CLI. Secrets are resolved and stored via **pluggable providers**. Writable backends are discovered from each installed package’s `thonnas.secrets_provider`, not from hardcoded folder names or cloud SDKs on the CLI package.

## How it works

1. **Built-in providers (always present)**
   - **Env**: read from `process.env` and `VAR_NAME_FILE`. Highest priority.
   - **Env file**: read existing values from each component’s `.env.{env}`.

2. **Contributed providers (`thonnas.secrets_provider`)**
   - Each component may declare `id`, `module`, `export`, and `priority`.
   - Factory: `createSecretsProvider({ projectRoot })`. The CLI loads only the export named in `thonnas.secrets_provider.export`.
   - The CLI dynamic-imports the module under that component directory (follows symlinks). It does not look up `components/infra-cdk` or `components/infra-docker` by name.
   - `store()` uses the first loaded backend that implements `store` and `supportsEnv(env)`.

3. **What the CLI writes**
   - After resolving, the engine still writes values into each component’s `.env.{env}`. The contributed backend is the canonical store for that environment when it supports it.

## Errors

If no writable backend supports the env, the CLI lists discovered contribution ids and which probed envs each supports (`development`, `local`, `beta`, `production`, `release`). It appends a backend’s `activationHint(env)` only when that backend was found and did not activate for the env. CLI-owned copy never mentions a cloud vendor unless a loaded backend’s hint did.

## Examples

A file backend (compose-host stays `infra.container.*`, not `infra.docker`) and a cloud backend both plug in the same way: declare `secrets_provider` and export `createSecretsProvider`. A test fixture that `supportsEnv(["beta"])` is enough to persist `config setup --env beta` without a cloud SDK.

## E2E

`test/e2e/config-secrets-fixture.test.ts` installs a stub `secrets_provider` in the workspace. It does not import `@aws-sdk/*` or talk to LocalStack from the CLI package.

