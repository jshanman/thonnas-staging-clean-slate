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

- **Beta:** `npm run build:dist:beta` or `npm run build:sea:beta` → init creates preferences with `http://beta.marketplace.thonnas-mvp.parfiamlabs.com`
- **Production:** `npm run build:dist:prod` or `npm run build:sea:prod` → init creates preferences with `http://marketplace.thonnas-mvp.parfiamlabs.com`

Or set `THONNAS_ENV` yourself: `THONNAS_ENV=production npm run build:dist`.

**Artifact contract (aligns with install script and S3):**

- **Artifact name:** `thonnas-cli-{version}.tar.gz` (version from `thonnas-package.json` or `package.json`).
- **S3 key pattern:** `{prefix}/{version}/thonnas-cli-{version}.tar.gz` (e.g. `beta/0.2.0-beta.1/thonnas-cli-0.2.0-beta.1.tar.gz`).
- **Latest:** Install script and S3 strategy use a separate “latest” pointer (metadata or redirect at `{prefix}/latest`) so version pinning can be added later without changing the script.

See FEAT-001 design (Section 8) for full contract.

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

Thonnas uses upstream `rulesync.generate()` for target-specific output. Upstream currently supports one `.rulesync` input root via `inputRoot`; Thonnas adds package-aware aggregation across installed libs, components, modules, and project overrides before calling rulesync.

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


