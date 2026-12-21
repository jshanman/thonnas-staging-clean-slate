# Thonnas CLI

Package manager for inline code installation. Install components and modules directly into your project structure.

## Installation

```bash
npm install -g @thonnas/cli
```

## Usage

```bash
# Initialize a new Thonnas project
thonnas init

# Install a component
thonnas component install @thonnas/api-nest

# Install a module
thonnas module install @thonnas/tm-user

# Sync AI rules/commands from installed packages
thonnas ai sync

# List all installed components, modules, and libs
thonnas list

# List installed components
thonnas component list

# List installed modules
thonnas module list

# Get help
thonnas --help
```

## Dist build (beta deploy)

Produce a distributable tarball for publishing/deploying this CLI (e.g. for S3 and install script). This is part of this project's build process, not the `thonnas build` command:

```bash
cd components/cli-node-thonnas-cli
npm run build
npm run build:dist
# Optional: output to a specific directory
THONNAS_DIST_OUTPUT=../generated npm run build:dist
```

**Default registry in built CLI:** The default `registry_url` written by `thonnas init` comes from `thonnas-config.json` for the build env. Generated files live under `src/generated/`. Helper scripts set the env, generate defaults, and run the build:

- **Beta:** `npm run build:dist:beta` or `npm run build:sea:beta` → init creates preferences with `https://beta.marketplace.thonnas-mvp.parfiamlabs.com`
- **Production:** `npm run build:dist:prod` or `npm run build:sea:prod` → init creates preferences with `http://marketplace.thonnas-mvp.parfiamlabs.com`

Or set `THONNAS_ENV` yourself: `THONNAS_ENV=production npm run build:dist`.

**Artifact contract (aligns with install script and S3):**

- **Artifact name:** `thonnas-cli-{version}.tar.gz` (version from `thonnas-package.json` or `package.json`).
- **S3 key pattern:** `{prefix}/{version}/thonnas-cli-{version}.tar.gz` (e.g. `beta/0.2.0-beta.1/thonnas-cli-0.2.0-beta.1.tar.gz`).
- **Latest:** Install script and S3 strategy use a separate “latest” pointer (metadata or redirect at `{prefix}/latest`) so version pinning can be added later without changing the script.

See FEAT-001 design (Section 8) for full contract.

## Previous-release baseline (`thonnas module build`, `thonnas component build`, `thonnas lib build`)

The three build commands build their update set (`patches/update/` for modules and components, `thonnas-update.json` for libs) against the previous release. By default the CLI finds it itself from **git release tags** (the highest tag strictly below the version being built; tag forms `X`, `vX`, `<package>@X` and `<name>-X`), snapshots that commit under `.thonnas/tmp/prev-baseline/` and removes the snapshot after a successful build. Add `.thonnas/tmp/` to `.gitignore`.

| Flag | Meaning |
|---|---|
| *(none)* | Auto-detect the latest release tag below the current version. Never picks an untagged commit. |
| `--prev-ref <version\|ref>` | Use a release version (looked up as a tag) or any git ref (branch, tag, SHA) as the previous release. |
| `--prev-version <path>` | Use a previous checkout you provide, exactly as before. The path is never modified or deleted. |
| `--no-update-set` | Build the create-all set only (for example a first release). |

The three flags are mutually exclusive.

- **Missing tags:** if no earlier tag is found, the clone is shallow, or the repository is not under git, the build fails with exit code **3** and says why. The CLI makes no network call; run `git fetch --tags` and build again, or choose a baseline with the flags above.
- **Stale tags:** if versions were committed after the chosen tag but have no tag, the build warns that the baseline may be stale. If your clone is missing tags run `git fetch --tags`; otherwise pass `--prev-ref <tag>` to choose the baseline yourself.
- **Failed builds:** the snapshot is kept so you can inspect it, and its path is printed. The next build removes baselines left by earlier runs (only directories the CLI created, and never one in use by a build that is still running).
- **`--json`:** the result includes a `baseline` object with `source` (`tag`, `ref`, `path` or `none`), and, where they apply, `version`, `tag`, `commit`, `path` and `retained`. `prevVersion` is kept for compatibility.
- **Exit codes:** `3` means the baseline could not be resolved; other failures keep exit code `1`.
- **Release note:** see [docs/release-notes/previous-release-baseline.md](docs/release-notes/previous-release-baseline.md).
- **Components and libs (behavior change):** `thonnas component build` and `thonnas lib build` used to build an update set only when you passed `--prev-version`. They now auto-detect the previous release like `module build`, so a **first release (no earlier tag) must pass `--no-update-set`**, and scripts that run `thonnas lib build .` or `thonnas component build .` in CI need either an earlier tag in the clone (full history, `fetch-depth: 0`) or `--no-update-set`. For a component or lib that lives in a subfolder of a repo, the baseline is that subfolder at the previous tag. `lib build` does not require git: `--no-update-set` and `--prev-version <path>` still work outside a repository, while the default needs git and otherwise exits `3` with the alternatives.

## Namespaces (package scopes)

Every package name is `@scope/name`. The scope is a namespace owned by one developer account on the marketplace. There is no default scope: the CLI no longer turns an unscoped name into `@thonnas/<name>`.

- `thonnas component build`, `module build` and `lib build` read the name from `thonnas-package.json`. A missing, unscoped or malformed name stops the build and says which scope to use. When you are signed in the CLI also asks the marketplace (`GET /api/v1/namespaces/mine`) and stops if you do not own the scope, pointing to how to request it. If the marketplace cannot be reached, or you are signed out, it warns (or says nothing when signed out) and carries on; the marketplace checks again at publish.
- `thonnas publish` needs a `.meta.json` sidecar with a scoped name, compares the name with the `package.json` inside the tarball (both names are shown when they differ), checks ownership the same way, and prints the marketplace's own message when it refuses (`namespace_not_owned`, `scope_mismatch`).
- The scope rules live in `src/lib/package-scope.ts` and mirror the API's `scope-name.ts`. `test/fixtures/scope-contract.cases.json` is the shared case table; the marketplace repository keeps a copy and tests it too, so the two cannot drift. Change the table in both.

## Infrastructure Orchestration

`thonnas infra plan|apply|destroy` runs each component that implements a two-segment `infra.{tool}` strategy (for example `infra.cdk` on `components/infra-cdk`) by spawning the **shell command prefix** from `thonnas.infra_provider` (`plan` / `apply` / `destroy`), then appending forwarded argv (shared flags plus `--<name> <value>` derived from `--<provider-key>:<name>=<value>`). Example prefix: `npm run infra:plan --`. **Shared** Thonnas flags (`--env`, `--root-domain`, …) are forwarded to every provider. **Provider-only** options use `--<provider-key>:<name>=<value>`; the prefix must match that manifest’s `key` (see `infra-cdk` for `key: "infra-cdk"`).

```bash
thonnas infra plan \
  --env beta \
  --infra-cdk:account-id=123456789012 \
  --infra-cdk:region=us-east-2 \
  --root-domain thonnas-mvp.example.com \
  --image-tag beta-2024-11-26 \
  --git-tag v0.4.0

# Target a single provider
thonnas infra apply --env beta --component infra-cdk

# Target a single strategy (plan, apply, or destroy)
thonnas infra destroy --env beta --strategies infra.identity.oidc --yes
```

- `plan` produces provider-specific artifacts only (no AWS changes).  
- `apply` runs the provider's plan and immediately calls its CDK/Terraform/Pulumi deploy step.  
- `destroy` prints a stack preflight then waits for confirmation. Pass `-y, --yes` to skip the prompt (`--force` is still passed to CDK automatically).  
- `--component <key>` bypasses discovery and executes scripts in one component.  
- `--strategies <keys>` limits plan, apply, and destroy to those strategy keys (for example `infra.identity.oidc`). Omit it on destroy to tear down every planned stack.  
- Providers define shell command prefixes (`plan` / `apply` / `destroy`) and optional `key` in `thonnas.infra_provider`; unknown `--<key>:...` prefixes error with a pointer to that manifest.

Writable secret backends are discovered the same way: each package may declare `thonnas.secrets_provider` (`id`, `module`, `export`, `priority`). Built-in env / `.env.{env}` providers stay first. See [docs/config-secrets-providers.md](docs/config-secrets-providers.md).

## Scripts Runner

Thonnas CLI supports npm-like scripts defined in `thonnas-package.json`.

```json
{
  "name": "my-project",
  "version": "1.0.0",
  "scripts": {
    "start": "docker-compose up",
    "test": "npm run test:api && npm run test:web",
    "build": "npm run build:api && npm run build:web"
  }
}
```

### Commands

- `thonnas run [script]` – execute a script or list all scripts with `--list`
- `thonnas start` – alias for `thonnas run start`
- `thonnas test` – alias for `thonnas run test`
- `thonnas build` – alias for `thonnas run build`

Pass arguments to scripts the same way you would with npm: `thonnas run test -- --watch`.

Every script runs from the project root and receives the following environment variables:

- `THONNAS_PROJECT_ROOT` – absolute path to the current project
- `THONNAS_CLI_VERSION` – version of the CLI running the script
- `THONNAS_ENV` – target environment (e.g. `development`, `beta`). Set via `thonnas build --env beta` or `THONNAS_ENV=beta thonnas build` so that build scripts and config resolution use values from `thonnas-config.json` for that env (e.g. `config.beta.registry_url`, `config.beta.install_url`). Run `thonnas config resolve --env beta` first if your build depends on resolved config.

## Global libs

Libs can be installed once per machine instead of per project. Global installs accept **libs only** (components and modules are rejected), need no project, git repo or clean tree, and write nothing into any project.

```bash
thonnas install @thonnas/sdk-thonnas -g     # installs under ~/.thonnas/libs, with its lib dependencies
thonnas lib list -g                         # list machine-wide libs (--json supported)
thonnas lib remove sdk-thonnas -g           # remove it and the sibling libs only it needed
thonnas lib remove sdk-thonnas              # project scope: remove from this project
```

- `thonnas lib remove` fails, naming the dependents, when another installed lib still needs the lib (override with `--force`), and fails with exit code 1 naming the key and the searched path when the lib is not installed. `--dry-run` previews and `--json` is supported.
- Paid packages cannot be installed globally (they need a linked project); install them inside your project.
- A directory under your home that is not inside a real thonnas project is treated as having no project, even though `~/.thonnas` exists.
- Location: `THONNAS_GLOBAL_HOME` relocates the global root (the directory that contains `.thonnas`). `THONNAS_HOME` may name the `.thonnas` directory itself and must end in `.thonnas`. Tests and CI should always set one of them to a temp directory; under `NODE_ENV=test` global commands refuse to run without it.
- Applying them: `thonnas ai sync` runs the project pass, then a second pass that applies machine-wide libs to `~/.claude` and `~/.cursor` (claudecode and cursor targets only). Inside a project, a lib the project also has is skipped for the global pass (project copy wins; its earlier global outputs are kept, not deleted). Outside any project only the global pass runs, and with nothing installed globally it prints "Nothing to sync" and exits 0.
  - `--no-global` runs the project pass only; `--global-only` runs only the global pass; both together is a usage error (exit 2). `--targets` applies to both passes, `--dry-run` and `--check` cover the global pass too (`--check` fails while the machine-wide output is out of date).
  - Preferences (user level): `thonnas pref set ai.global.enabled false -g` turns the pass off; `ai.global.targets claudecode,cursor` sets its targets. Flags override preferences.
  - `thonnas install` and `thonnas setup` quiet syncs and `thonnas rulesync generate` stay project-only. The JSON output of `ai sync` keeps its old fields and adds `global`, `passes` and `errors`.
- Safety of the global sync: rulesync renders into a scratch directory and thonnas installs the files itself. Every file it would replace is copied first to `~/.thonnas/backups/<YYYYMMDDTHHMMSSmmm-pid>/`, keeping the path relative to your home (restore by copying a file back); the 10 most recent backup runs are kept. What it wrote is recorded in `~/.thonnas/global-sync-manifest.json` with a sha256 per file. A removed lib's outputs are deleted only when the file is unchanged since it was written; files you edited stay. Only `rules`, `commands`, `skills` and `agents` under `~/.claude` and `~/.cursor` are ever written. MCP, hooks and permissions are never synced globally yet (they would replace your own entries).
- `thonnas lib remove <key> -g` cleans the lib's global AI outputs afterwards, but only if a global sync happened before; `--no-sync` skips that.
- Diagnosing: `thonnas doctor` adds a **Global (machine-wide)** section whenever machine-wide libs are installed or an earlier global sync left outputs (nothing is shown, and nothing is created in your home, otherwise). It lists the libs, the manifest state and one line per output that is not fine:
  - `missing` (deleted since the sync), `edited` (changed since the sync; sync cleanup leaves it alone, and `ai sync` backs it up before replacing it), `stale` (the lib source changed since the sync), `unapplied` (a new lib or file the next sync will add), `conflict` (a file of yours already sits where a lib wants to write; the next sync backs it up and replaces it), `orphaned` (its lib is no longer installed; the next `ai sync` outside a project or `lib remove <key> -g` cleans it), `unconfirmed` (recorded by an interrupted sync), `unsafe` (a manifest path that fails the safety check; not read).
  - These are warnings: `doctor` still exits 0. Only an unreadable or unsupported manifest fails (exit 1). The fix for everything else is `thonnas ai sync`. The section also lists the backups available and how to restore (copy a file back from `~/.thonnas/backups/<run>/`, whose paths are relative to your home).
  - The out-of-date check renders the libs into a scratch directory under `~/.thonnas/tmp` and removes it (it takes a few seconds; `thonnas doctor --no-global-check` skips it, and it is also skipped when the preference `ai.global.enabled` is false); it takes no lock and writes no output file. If it cannot run, the other findings still print with the reason. Inside a project, libs the project also has are left out (project copy wins). `--components` and `--modules` leave the section out.
  - `--json` adds an extra `global` field; every existing field is unchanged. A global failure counts as one failed check in `summary`.
- Isolation for tests and CI: set `THONNAS_GLOBAL_HOME` to a temp directory. `test/scripts/global-clean-slate-e2e.sh` walks the whole lifecycle (install -g, ai sync twice, doctor, edit and delete, restore, remove -g) with the real tools against a throwaway home and checks that the real `~/.thonnas`, `~/.claude` and `~/.cursor` rule, command, skill and agent directories are unchanged.
- rulesync 43 note: AGENTS.md-style subagents are written to `.agents/agents/` now; `.agents/subagents/` is no longer written. A leftover `.agents/subagents/` directory from older versions is not deleted automatically; delete it by hand when you no longer need it.

## AI Workflow Sync

Users only need Thonnas. `rulesync` is embedded as an internal CLI dependency, so normal project setup does not require installing `rulesync`, `npx`, or a separate npm package.

```bash
thonnas ai sync
thonnas ai sync --targets agentsmd,cursor
```

By default, sync writes root `AGENTS.md` instructions plus Cursor-specific `.cursor/rules` output. When always-apply Cursor rules are generated, Thonnas consolidates those instructions into `AGENTS.md` and writes a managed `CLAUDE.md` compatibility reference if the project does not already have one.

`thonnas install` and `thonnas setup` attempt a quiet `agentsmd,cursor` sync after packages are available. The advanced compatibility namespace is:

```bash
thonnas rulesync generate --targets agentsmd,cursor
```

Thonnas uses upstream `rulesync.generate()` for target-specific output. Thonnas passes one aggregated `.rulesync` directory to upstream via `inputRoots`, and adds package-aware aggregation across installed libs, components, modules, and project overrides before calling rulesync.

Aggregation order is deterministic:

1. Installed libs under `.thonnas/libs/{lib-key}/.rulesync`
2. Components under `components/*/.rulesync`
3. Modules under each component `module_path`
4. Local project overrides at `.rulesync` and `project/.rulesync`

Later sources override earlier duplicate relative paths and emit warnings. Lib packages can ship reusable AI workflow content by including `.rulesync/rules`, `.rulesync/commands`, `.rulesync/subagents`, or `.rulesync/skills`.

## Global Options

- `-V, --version` - Output the current version (root only)
- `-v, --verbose` - Enable verbose logging

> **Breaking change:** `thonnas -v` no longer prints the version. Use `thonnas -V` or `thonnas --version` instead. `-v` now enables verbose logging (global and on `setup`, `build`, `start`, `stop`).
- `--debug` - Enable debug logging with detailed output
- `--quiet` - Suppress non-essential output
- `--json` - Output in JSON format
- `--dry-run` - Simulate actions without making changes
- `--yes, -y` - Skip confirmation prompts
- `--force` - Force operation, skip safety checks
- `--use-local-packages [path]` - Use `.thonnas/packages/mocks/@thonnas` (or a custom directory) instead of the registry
- `--ai-provider <provider>` - Enable AI-assisted patch merging (e.g. `ollama-codellama:7b`, `cursor-gpt-4o`)
- `--skip-ai-validation` - Keep Tier 3 merges but skip Tier 4 validation

## AI-Assisted Patch Application

Tier 3/Tier 4 merging lets Codellama (or another provider) resolve patch conflicts before they reach the user. To enable it locally or in CI:

1. Install [Ollama](https://ollama.ai/download) and pull Codellama:
   ```bash
   brew install ollama
   ollama pull codellama:7b
   ollama serve
   ```
2. Run the CLI with the provider flag:
   ```bash
   thonnas install --use-local-packages --ai-provider ollama-codellama:7b --yes
   thonnas component install @thonnas/api-nest --ai-provider ollama-codellama:7b
   ```
3. Optionally set an environment variable instead of CLI flags:
   ```bash
   export THONNAS_AI_PROVIDER=ollama-codellama:7b
   ```

### AI E2E Tests

The `test/e2e/install-command-ai-merge.test.ts` suite verifies Codellama end-to-end. It is skipped by default; run it manually after building the CLI and ensuring Ollama is running:

```bash
cd components/cli-node-thonnas-cli
npm run build
RUN_E2E_TESTS=true AI_E2E_PROVIDER=ollama-codellama:7b npm test -- test/e2e/install-command-ai-merge.test.ts
```

If the provider is unavailable the suite reports a skip; successful runs assert that Tier 3 AI merges preserve local edits while applying package patches.

## Development

### Setup

```bash
# Install dependencies
npm install

# Build
npm run build

# Run tests
npm test

# Run tests with coverage
npm run test:coverage

# Development mode (with auto-rebuild)
npm run build:watch
```

### Testing

```bash
# Run all tests
npm test

# Run only unit tests
npm run test:unit

# Run only integration tests
npm run test:integration

# Watch mode
npm run test:watch
```

### Project Structure

```
components/cli-node-thonnas-cli/
├── bin/                    # CLI executable
├── src/
│   ├── bin/               # Main CLI entry point
│   ├── lib/               # Core libraries
│   └── commands/          # Command implementations
├── test/
│   ├── integration/       # Integration tests
│   ├── helpers/           # Test utilities
│   └── fixtures/          # Test data
└── dist/                  # Compiled output
```

## Phase 1: Foundation (Current)

This is Phase 1 of the Thonnas CLI implementation. Currently includes:

- ✅ CLI structure with Commander.js
- ✅ Logging system with level-based filtering
- ✅ Output formatter (text and JSON modes)
- ✅ Environment detection (CI, TTY, colors)
- ✅ Configuration management
- ✅ Update notifier
- ✅ TypeScript setup with strict mode
- ✅ Jest testing infrastructure

**Next**: Phase 2 will add Git operations, pre-flight checks, and the init command.

## License

MIT

### Paid-on-deploy packages and production deploys

A package the marketplace declares paid-on-deploy installs free as an evaluation (`thonnas install` says so and records it in `.thonnas/installed-packages.json`). When the
project has such a record, `thonnas release --env production` and `thonnas infra apply --env production` first ask the linked marketplace to authorize the deploy: an
unpaid plan stops the command with exit code 3 and a payment link (pay, then run it again); a saved card within the authorization is charged and the command goes on;
an unreachable marketplace is warned about and the deploy goes on. No record means no call. `--dry-run`, other environments and `release --hook rollback` are not checked.

### Recurring packages and the deploy heartbeat

A package sold as a subscription (`subscription_install`, or `subscription_deploy`, which installs free as an evaluation and is paid at the first production deploy) is
recorded at install like the paid-on-deploy ones; `thonnas install` says the recurring price and interval of a deploy subscription. A subscription lives only while the
project still uses the package, so after a SUCCESSFUL production `thonnas release` or `thonnas infra apply` the CLI sends a heartbeat to the linked marketplace
(`POST /api/v1/projects/:id/heartbeats`): every package in `.thonnas/installed-packages.json` as `{packageId, version}`. The marketplace ends, at the close of the paid
period, the subscriptions that are not in the list, and continues the ones that are listed again. The CLI prints one summary line and names each package that will end
with its date; installing the package again before then keeps it.

- Sent only when the project holds a recurring install record, for `--env production` (`prod` is production), and never after a failed deploy, for `release --hook rollback`,
  or with `--dry-run`. A partial release (`--target-component`) sends the same full manifest.
- An empty list is never sent (the marketplace would refuse it, because it would end every subscription). More than 500 packages is one warning and no call.
- No project link or not logged in is one warning. An unreachable or failing marketplace is a warning too: the deploy stands and keeps its own exit code, and the next
  production deploy sends the heartbeat again.
- `--json` adds a `{"heartbeat": {...}}` line with the result; `--quiet` keeps only the warnings.
- A project with only a subscribe-on-install record sends the heartbeat but asks for no deploy authorization (only `one_time_deploy` and `subscription_deploy` records are
  authorized at deploy).
- Residual risk: the CLI has no remove command. If a recurring package is deleted by hand and it was the project's only recurring record, no record is left to trigger a
  heartbeat, so its subscription ends only when a later heartbeat is sent (another recurring package, or the package installed again and removed through the marketplace).

### Production deployment records (FEAT-010)

After a SUCCESSFUL production `thonnas release` (not a dry run, not another environment) the CLI also records a **deployment** with the linked marketplace
(`POST /api/v1/projects/:id/deployments`) when the project holds any premium (monetized) package, of any type, or this machine already reported a deployment
before. The marketplace uses it to credit the packages that are live in production. It carries a random deployment id, the time, every installed package as
`{packageId, version}` and the SHA-256 hash of a beacon secret (never the secret).

- **Never blocks a release.** The heartbeat and the deployment post share one time budget (default 7 s total, 3 s per attempt, at most two retries); a dead, slow or
  failing marketplace adds at most that, prints one warning and leaves the release exit code and output as they were. Tune with `THONNAS_DEPLOY_REPORT_BUDGET_MS` and
  `THONNAS_DEPLOY_REPORT_TIMEOUT_MS`.
- **Local state** in `.thonnas/deployments/` (the folder ignores itself): `ledger.json` (every deployment this machine reported, with its manifest), `outbox.json` (posts
  that could not be delivered, replayed by the next `release`, `install`, `infra apply` or `deployment report`) and `secrets.json` (the beacon secret per project and
  environment: keep it private; losing it is repaired by the next release, which mints a new one).
- **Rollback** (`thonnas rollback --env production --release-id <id>`) posts a NEW deployment that restores the manifest of the earlier deployment. The release receipt ids
  belong to the infra provider, so the ledger can match an id only when it equals an image tag or git tag the release was made with; otherwise the rollback is reported as a
  return to the previous deployment, and you can correct it with `thonnas deployment report --env production --restores <deploymentId>` (`thonnas deployment status` lists
  the ledger). The ledger is local: on another machine or a CI runner without it a rollback only warns.
- **CI step**: `thonnas deployment report --env production [--restores <id>] [--json]` records a deployment without `thonnas release`; it exits 0 for every marketplace problem.
- `infra apply` posts no deployment (a deployment is a release); the heartbeat there is unchanged.

### Deployment beacon (FEAT-010)

A production deployment earns its packages' publishers only while the production environment still exists. The marketplace keeps a lease per deployment; a **beacon** in your cloud renews it once a day. Infra components implement the `infra.thonnas-beacon` strategy to provide one.

**What `thonnas` does**
- `thonnas infra apply --env production` (a full apply, not a dry run) ends by calling the provider's `beaconProvision --env production --project-root <dir>`: it creates or updates the one beacon next to the infrastructure. The beacon secret travels only in the environment variable `THONNAS_BEACON_SECRET`.
- After `thonnas release` (or `thonnas rollback`) for production has reported its deployment, it calls `beaconTrigger` once with `--project-id <id> --deployment-id <id> --registry-url <url> --manifest-file <path>`: the provider stores which deployment is live and runs the beacon once, so the lease is renewed straight away. A failure is one warning that names `thonnas infra apply`; the exit code of the release is unchanged.
- A full `thonnas infra destroy --env production` calls `beaconDeprovision`. A partial destroy (`--component`, `--strategies`, `--target-component`) does not.
- `thonnas infra beacon-trigger --env production` runs `beaconTrigger` once without deployment data, for support and local checks (it exits non-zero when the provider fails).
- A provider that releases but declares no beacon commands still works, with one warning that its packages earn only while releases renew the lease. A provider with nothing to probe declares `"thonnas": { "beacon": "not-applicable" }`.

**For component authors:** declare all three of `beaconProvision`, `beaconTrigger`, `beaconDeprovision` under `thonnas.infra_provider` (declaring some is an error) and `"thonnas": { "beacon": { "handler": "<module exporting createHandler>" } }`. Prove it with the offline conformance suite (no cloud calls):

```powershell
thonnas test infra-conformance --provider <component-key> --strategy thonnas-beacon
```

It runs `beaconProvision --dry-run --out <dir>` and checks the template (production only, one beacon and idempotent, no VPC/NAT/instances, read-only role, nothing retained on destroy, secret never in the template or output) and runs the declared handler against a local fake marketplace (exact ping fields, secret only in the Authorization header, unhealthy or silent when the stack is gone, healing after `unknown_deployment`, an unreachable marketplace never makes it throw). Every check runs and the report names each failure; the exit code is 1 on any failure. The suite uses `--provider`, not `--component`, because `thonnas test` already owns `--component`.

**Secret rotation:** the secret is stable per project and environment. To rotate it, delete `.thonnas/deployments/secrets.json` and release again: a new secret is created and the marketplace replaces the claim for the current deployment.

### Monetization gates

The marketplace decides which paid paths are on for you; `thonnas login` stores the decision in `~/.thonnas/params.json`, `install`, `release` and `infra apply` refresh it when it is older than 5 minutes, and a path that is off is refused with one plain message (`[feature_unavailable]`, exit code 1) before any order or download. See [docs/monetization-gates.md](docs/monetization-gates.md).

