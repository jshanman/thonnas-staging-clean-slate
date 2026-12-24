# Authoring thonnas-cicd.json (cicd.workflow)

Write portable JSON only. Do **not** hand-write `.github/workflows`, Jenkinsfiles, `${{ }}`, `uses:`, `runs-on` / `runsOn` on packages, or job-graph `needs`. Adapters (`cicd-github-actions`) generate runner files.

Full contract: `.thonnas/libs/arch-thonnas/spec/strategies/docs/cicd.workflow.md` (lib checkout: `spec/strategies/docs/cicd.workflow.md`)
Schema: `.thonnas/libs/arch-thonnas/spec/schemas/thonnas-cicd.v1.schema.json`
Examples: `.thonnas/libs/arch-thonnas/spec/schemas/fixtures/thonnas-cicd/v1/`

## Which file

A file is exactly one `kind`. Never combine package and project in one file.

| Situation | File | `kind` |
|-----------|------|--------|
| Component, module, or lib contributions | `{package}/thonnas-cicd.json` | `package` |
| This git remote’s pipelines (branches, `on`) | git root `thonnas-cicd.json` **or** `thonnas-cicd.project.json` | `project` |
| Standalone repo that is both a package and a git project | **two files**: `thonnas-cicd.json` (package) + `thonnas-cicd.project.json` (project) | |

Marketplace packages ship only the package file. Project files stay in the consuming git repo.

## Package (`kind: package`)

```json
{
  "schemaVersion": "1",
  "kind": "package",
  "contributes": {
    "test": { "unit": { "run": "npm test" } },
    "build": { "compile": { "run": "npm run build" } }
  },
  "hooks": [{ "id": "coverage", "run": "npm run test:coverage", "after": "test.unit" }],
  "artifacts": [{ "name": "dist", "paths": ["dist/"] }],
  "imports": { "config": ["MY_PREFIX"], "secrets": ["MY_TOKEN"] }
}
```

- `run` is shell relative to the package directory (`workingDirectory` optional).
- `imports` lists **names** that exist in this package’s `thonnas-config.json` / `thonnas-secrets.json` (`imports`, `exports`, or `internal`). Not GitHub `secrets.` syntax.
- Two different “imports”: package-graph secrets (`thonnas-secrets.json` exports/imports) vs runner names (`thonnas-cicd.json` `imports.secrets` = names **this package’s jobs** need in the env **after** `identity.assume` + `config.resolve`). Do not invent `cicd.exports.secrets`. Infra packages contribute `identity.assume`, `infra.plan`, and `infra.apply` (`scope: "project"`). App packages declare their own config in `thonnas-config.json` and do not copy provider keys into cicd files. Adapters must **not** treat `imports.secrets` as “upload these values to GitHub” for cloud credentials. GitHub-native tokens may still use GitHub secrets. Runners resolve non-secret config with `thonnas config resolve`.
- `scope: "project"` on deploy steps (`identity.assume`, `config.resolve`, `infra.plan`, `infra.apply`) runs once for the git repo.
- Forbidden on packages: `pipelines`, `on`, `uses`, `needs`, `runsOn` / `runs-on`, branch names, `${{ }}`, `setup` stage.

## Project (`kind: project`)

```json
{
  "schemaVersion": "1",
  "kind": "project",
  "runsOn": "ubuntu-latest",
  "pipelines": [
    { "id": "pr", "on": { "event": "pull_request" }, "stages": ["validate", "test", "build"] },
    { "id": "beta", "on": { "event": "push", "branches": ["beta"] }, "stages": ["build", "deploy"], "env": "beta" }
  ]
}
```

`on.event`: `pull_request` | `push` | `manual`. Optional project `runsOn` (adapter maps this; packages must not set it). Optional pipeline `onDuplicate`: `parallel` | `cancel-previous` (default `cancel-previous` on `pull_request`, `parallel` otherwise).

Preview deployments: a pipeline may set `"deploySlug"` (needs `env`) to a fixed slug (`"demo"`: lowercase, digits, single hyphens, max 32, starts with a letter) or `{ "from": "branch" }` / `{ "from": "pr" }`. The adapter exports it as `THONNAS_DEPLOY_SLUG` to deploy, verify and teardown jobs; `thonnas config resolve`, `infra plan|apply|destroy` and `release` read it, so do **not** add `--deploy-slug` to package `run` strings and do not derive slugs in shell. `"teardown": true` (or `{ "destroyArgs": "--infra-cdk:purge-data=beta" }`) on a `pull_request` pipeline destroys that deployment when the PR closes; it is invalid without `deploySlug` and for a production env.

## Stages (omit empty)

validate (schema, lint, generate.check) → test (unit, integration) → build (version, compile, package, image) → e2e (fixture) → deploy (identity.assume, optional secrets.login, config.resolve, infra.plan, infra.apply, release) → verify (smoke, health). Marketplace pack/publish is `contributes.deploy.release`, not a cicd stage named `publish`.

Custom step ids allowed; extra stages are not. `setup` is adapter-owned.

After changing these files, the project owner runs the installed cicd adapter (`thonnas setup` / `generate`). Ordinary packages never commit generator code.
