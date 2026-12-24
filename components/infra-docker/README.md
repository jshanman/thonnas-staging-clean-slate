# infra-docker

Docker Compose orchestration component for managing multi-service container deployments using the [Docker Compose include pattern](https://docs.docker.com/reference/compose-file/include/).

**Component Key:** infra-docker  
**Component Type:** infra  
**Classification:** core-thonnas

## Purpose

Provides centralized Docker Compose orchestration for all containerized services in the Thonnas monorepo. This component uses the Docker Compose `include` feature to modularize compose files while maintaining a single orchestration point.

## Architecture

### Include Pattern

Each component maintains its own `docker-compose.yml` file in its component folder. This orchestration component includes all component compose files:

```yaml
include:
  - path: ../dbt-mongo/docker-compose.yml
  - path: ../dbt-postgres/docker-compose.yml
  - path: ../cache-redis/docker-compose.yml
  # ... all other components
```

**Benefits:**
- ✅ **Component Independence**: Each component defines its own services
- ✅ **Single Command**: Start all services from one location
- ✅ **Modular**: Add/remove components by updating include list
- ✅ **Consistent Networking**: One shared, project-scoped Docker network (`{project}-thonnas-network`) for all of a project's services

### Dependencies

This component provides both Docker containerization rules (Dockerfile patterns, image standards) and Docker Compose orchestration. It has no component dependencies. All other components with Docker Compose files depend on this component for orchestration.

## Usage

### Convenient NPM Scripts (Recommended)

From this component directory (`components/infra-docker/`):

```bash
# Start all services
npm run up

# Stop all services
npm run down

# View logs
npm run logs

# Check status
npm run ps

# Restart all services
npm run restart

# Validate configuration
npm run config
```

### From This Component Directory (Docker Compose)

```bash
cd components/infra-docker

# Start all services
docker compose up -d

# Stop all services
docker compose down

# View logs
docker compose logs -f

# Check status
docker compose ps
```

### From Project Root (Docker Compose)

```bash
# Start all services
docker compose -f components/infra-docker/docker-compose.yml up -d

# Stop all services
docker compose -f components/infra-docker/docker-compose.yml down

# View logs
docker compose -f components/infra-docker/docker-compose.yml logs -f

# Check status
docker compose -f components/infra-docker/docker-compose.yml ps
```

### Individual Services

```bash
# Start specific service (from project root)
docker compose -f components/infra-docker/docker-compose.yml up -d api-nest

# Start multiple services
docker compose -f components/infra-docker/docker-compose.yml up -d dbt-mongo cache-redis dbt-postgres
```

## Local AWS emulator selection

Two installed components can serve the vendor-neutral `infra.aws.emulator` strategy: `infra-localstack` and `infra-aws-emulator`. `e2e-build` includes the compose override of exactly one. It resolves the choice in this order: a non-empty `INFRA_CDK_AWS_EMULATOR` environment variable, then `project/config.json` (the env section, then `default`), then `infra-localstack`. If the default is not installed and exactly one implementer is, that one is used, so installing or removing an emulator needs no edit. With the AWS Emulator selected, `generated/.env.emulator` also carries the compose variables consumers interpolate (`INFRA_LOCALSTACK_ENDPOINT`, `INFRA_LOCALSTACK_REGION`, and the workspace paths of the generated credentials file and the proxy CA), and each included consumer compose file that names the unselected emulator is rewritten into a copy under `generated/consumers/` (the `depends_on` service key and the default URL) and included with `project_directory` set to the consumer's folder, so no consumer package is edited. A reference that cannot be rewritten (an emulator without a known profile) is reported with a warning. A malformed `project/config.json` fails the build instead of being ignored. An explicit value must name an installed component that lists `infra.aws.emulator` in `implements_strategies`; otherwise the build fails and names the value and the installed candidates. Contributed extras are unioned from both families (`infra.aws.emulator.services` / `s3Buckets` and the older `infra.aws.localstack.*`). The selected emulator's env file is written (`generated/.env.localstack` or `generated/.env.emulator`) and the other is removed. Beta (`start.beta.sh`) always uses LocalStack.

## Project and container naming

- **Compose project name** comes from the root `thonnas-package.json` `name` field (e.g. `thonnas-monorepo`) so the container group is consistent.
- **Container names** use the component/service name **without** a `thonnas-` prefix (e.g. `api-nest`, `reverse-proxy`) so that the reverse-proxy’s upstream hostnames (`api-nest:3000`, etc.) match the Docker network hostnames and routing works.

## Parallel checkouts (local instances)

Several checkouts or worktrees of one project can run their stacks on the same machine at the same time. The
thonnas CLI gives each checkout an *instance* name and passes it to these scripts:

| Variable | Meaning |
|---|---|
| `THONNAS_INSTANCE` | The checkout's instance name. The scripts use it, when set, instead of the project name for the compose project (`-p`), the default network name (`<instance>-thonnas-network`) and the stale-container filter. |
| `THONNAS_INSTANCE_PRIMARY` | `true` for the checkout that owns the plain project name; informational. |
| `THONNAS_NETWORK_NAME` | Still overrides the network name explicitly. |

With nothing set, behavior is unchanged (the first checkout keeps the plain project name). `THONNAS_PROJECT_NAME` is
never replaced by the instance: it also names deployed infrastructure.

- **No fixed `container_name`.** A fixed name can exist only once per Docker host, so a second checkout cannot start.
  `npm run e2e-build` warns about any literal `container_name` in the discovered compose files; if other services
  reach the container by that name, add a network alias instead.
- **Status hook.** `scripts/instance-status.sh --instance <name> --root <path>` is declared as
  `thonnas.local_instance.status_hook`. The CLI calls it before a checkout claims the plain project name:
  exit `0` nothing running under that name (or only this root's stopped containers), `1` running for this root,
  `2` held by a different root. It reads the `com.thonnas.project-root` label that e2e-build puts on the generated
  reverse-proxy service and, for stacks started before that label existed, the compose working directory. Paths are
  compared across Windows, WSL, MSYS and Docker Desktop spellings. Docker missing or unreachable counts as free.
  With `--ports` the hook also prints, one per line, the host ports the running stack of this root publishes (only when the
  exit code is `1`; nothing when another root holds the name or nothing runs). The CLI uses that list to know which ports
  its own running stack holds, instead of probing them or assuming the defaults, for example after the registry was lost.
- **Stop and release.** `stop.development.sh` keeps a checkout's reservation and its volumes; `--reset` removes volumes,
  images and the checkout's own network (`<instance>-thonnas-network`, unless `THONNAS_NETWORK_NAME` names a shared one). Freeing the reservation (name and host ports) is done by the thonnas CLI with `thonnas stop --release`, and
  reservations of deleted checkouts are reclaimed by the CLI automatically; neither needs anything from this component
  beyond the status hook.
- **Host port manifest.** Every `npm run e2e-build` writes `generated/host-ports.json`, declared as
  `thonnas.local_instance.port_manifest`. It lists each host port the generated stack publishes (component fragments,
  overrides, devtools and the reverse proxy's `REVERSE_PROXY_HOST_PORT`) as `{ key, default, bind?, label? }`. The thonnas
  CLI reads only this file to give each checkout its own free ports and passes them back as the same env vars, so write
  ports as `"${VAR:-default}:container"` (an interface prefix such as `127.0.0.1:` is kept). A literal port such as
  `"5432:5432"` is listed with `remappable: false`: the CLI cannot move it and warns for a second checkout. Ranges and the
  long `published:` syntax cannot be read and produce a build warning. Two components using the same variable must use the
  same default.
- **Stop.** `stop.development.sh` stops the main stack and then the separately started devtools container; both stay
  (stopped) for a quick restart. `--reset` removes both, and for devtools that also drops its two cache volumes
  (`devtools-node-modules`, `devtools-pnpm-store`). A problem with the devtools container (for example a missing generated
  devtools file) is a warning and never fails the stop. A stopped checkout therefore shows no running container to the
  status hook, so the thonnas CLI can reclaim the reservation once its folder is deleted.
- **URLs through the proxy.** When `REVERSE_PROXY_HOST_PORT` is not 80 and the environment is `development` or `local`,
  `generate-endpoints.ts` adds that port to every external endpoint served by the proxy (http, host `localhost`, `*.localhost` or the
  local root domain `THONNAS_LOCAL_ROOT`, no port or port 80), so derived URLs such as `http://api.localhost:20001` reach this checkout's proxy.
  https endpoints, other hosts, explicit ports, prebuilt `url` values and every deployed environment stay as written.
- **Literal ports in graphs.** `{hostPort:<endpoint>}` tokens in rendered graph files become literal numbers and cannot follow
  an allocated port; they are listed as non-remappable and the CLI warns for later checkouts.
- **Smoke test.** `bash scripts/test-two-instances-local.sh` starts two instances with the real scripts, checks
  that networks, containers and service-name resolution stay apart, and that stopping one leaves the other running
  (needs Docker and the `busybox:1.36` image).

## A component installed more than once

One component can be installed several times into one project, for example `api-nest`, `api-nest-custom-name-1`
and `api-nest-custom-name-2`. Each install is its own directory under `components/` with its own copy of the
templates and its own `thonnas.alias` in `thonnas-package.json`. `npm run e2e-build` gives every install its own host
ports, with no variable or port to set by hand.

**For project owners**

- The first install, the one without an alias, keeps the variable names and defaults it always had. Every aliased install
  gets its own variables: the template's `API_PORT` becomes `<ALIAS>_API_PORT` (alias in upper case, anything that is not a
  letter or digit becomes `_`, a leading digit gets an `I_` prefix), so `custom-name-1` gives `CUSTOM_NAME_1_API_PORT`.
  The same names are used for the main, override and devtools files of that install, and they appear in
  `generated/host-ports.json`, so the thonnas CLI allocates each one per checkout like any other port.
- The default of each variable comes from the infra graph (the endpoint on the same container port), or, for a port with no
  endpoint (a debug port), the next free number above the template default. The build prints one line per variable with the
  install, the variable, the default and where it came from.
- Rerun `thonnas infra graph --env <env>` after you add or remove an install. A build for an install that is not in the graph
  fails and names the alias. Defaults can move when installs are added or removed, but the variable names of the other
  installs never change, and a port a checkout has already reserved stays where it is.
- Two aliases that give the same variable name (`api-1` and `api_1`) fail the build naming both; rename one alias.
- Ports written as `{hostPort:<endpoint>}` tokens stay assigned by the graph and are not moved per checkout.

**For component authors**

- Write every published port as `"${VAR:-default}:container"`. A literal port (`"8080:80"`), a range or the long
  `published:` form cannot be given a separate port per install: for a component that is installed more than once the build
  fails, naming the install and the line. A component installed once only gets a warning.
- Do not set `container_name`; a container name can exist only once on a Docker host (same rule as for parallel checkouts).
- Name named volumes `{serviceName}-data`. Compose gives two installs that declare the same top-level volume name one shared
  volume, so two database installs would write into one data directory. The build fails when two installs of one component
  declare the same volume name.
- In an override or devtools file, use `{serviceName}` as the service key too, so the file belongs to its own install.
- Why the variable is renamed rather than the value set: the allocator keys ports by variable name, and two installs with
  one variable would receive one port.

## Networking

All of a project's services share one Docker network. Every compose file refers to it by the fixed
Compose-internal alias `thonnas-network` (`networks: - thonnas-network` on each service), but the **real**
Docker network is project-scoped: `${THONNAS_NETWORK_NAME:-{project-name}-thonnas-network}` (for example
`clean-thonnas-network`). Any number of thonnas projects can therefore run side by side on one machine
without sharing a network. Set `THONNAS_NETWORK_NAME` explicitly only to override this (see below).

The network is declared **once**, in the generated `generated/docker-compose.generated.yml`:

```yaml
networks:
  thonnas-network:
    external: true
    name: ${THONNAS_NETWORK_NAME:-{project-name}-thonnas-network}
```

Component compose files, override files and devtools files may still declare their own
`networks: thonnas-network: external: true` block so they work when run standalone. `e2e-build` strips that
top-level block (and only that key; other networks and service-level `networks:` references are kept) from the
fragments, overrides and devtools files it includes. Compose rejects two differing declarations of the same
external network (`networks.thonnas-network conflicts with imported resource`), so do not add a top-level
`networks:` declaration to an override file by hand and expect it to be preserved.

`thonnas start` (`start.development.sh`) creates the network and exports `THONNAS_NETWORK_NAME` so every
`docker compose` call resolves the same name. If you run compose by hand, create it first:
`docker network create "${THONNAS_NETWORK_NAME:-thonnas-network}"` (`npm run up` does this).

### Regenerating compose files

Generated fragments (`generated/compose-fragments/*.yml`) and compose files are rewritten **only** by
`thonnas build` (or `npm run e2e-build` in `components/infra-docker`). `thonnas infra graph` only writes the
infra graph. After editing a component compose file, re-run `thonnas build`. When docker is available,
`e2e-build` runs `docker compose config -q` on its output and fails naming the offending file.

## Beta / single-EC2 deploy

The same stack (including the reverse-proxy) runs on a **single EC2 instance** when deployed via the compose-host strategy (CDK). See [infra-cdk/docs/deploy-beta.md](../infra-cdk/docs/deploy-beta.md). The EC2 user-data clones the repo, writes `.env.thonnas` (with `THONNAS_ENV`, `*_HOST`, and `*_EXTERNAL_HOST` for each published service), and runs `docker compose up`. The reverse-proxy image is built on EC2 from the same context (routes script baked in); ensure **`generated/` is present** in the repo (run `npm run e2e-build` and commit `generated/` before deploying, or generate in CI).

## Two environments sharing one host (e.g. Oracle Cloud staging/production)

`scripts/start.beta.sh` supports two environment variables so a single host can run more than
one environment's full stack side by side, without either colliding with the other — added for
`infra-oracle-cloud`'s compose-host topology (FEAT-002 Phase 4), but generic to any future
multi-environment-on-one-host setup:

- **`THONNAS_NETWORK_NAME`** (default: `{project-name}-thonnas-network`, e.g.
  `thonnas-marketplace-thonnas-network` — not a bare literal, so two unrelated thonnas projects
  on the same host never join the same network by accident) — the real underlying Docker
  network name each environment's compose project joins. Set this explicitly per environment
  when it's the *same* project sharing a host with itself (e.g.
  `thonnas-network-staging` / `thonnas-network-production`) so neither environment's
  same-named services (`search-opensearch`, etc.) end up on the same network. The
  Compose-internal alias every fragment references (`networks: - thonnas-network`) never
  changes — only the real network it resolves to does, via the generated compose file's
  `networks.thonnas-network.name` field.
- **`SKIP_REVERSE_PROXY`** (default: unset) — when set, `start.beta.sh` starts every service
  *except* `infra-docker-reverse-proxy`. Only one reverse-proxy container may bind a shared
  host's public 80/443 at a time; when two environments share a host, start exactly one
  instance-level proxy separately (outside either environment's own compose project) instead of
  letting each environment start its own.
- **`scripts/merge-reverse-proxy-routes.sh <routes-1> <routes-2> [...] <output>`** — concatenates
  multiple environments' own generated `reverse-proxy-routes.txt` files into one combined file
  for that one, shared, instance-level proxy to mount. No change was needed to the proxy's own
  `entrypoint.sh` — it already just reads whatever routes file it's given.

`THONNAS_PROJECT_NAME` (already supported by `start.beta.sh` before this) still needs setting
per environment too (e.g. `thonnas-staging` / `thonnas-production`), so each environment's
compose project — and therefore its containers — stay distinct.

## Environment Variables

Each component manages its own environment variables. See individual component folders for `ENV.local.example` files.

## Adding New Components

To add a new component to the orchestration:

1. Create the component's `docker-compose.yml` in its component folder
2. Add entries to `thonnas-infra.wiring.yaml` (docker_compose.include, reverse_proxy.routes, published_services as needed)
3. Add corresponding include/env lines to `docker-compose.yml` (with `# @component-include-{component}` annotations)
4. Run `npm run generate:infra` to regenerate `generated/` files
5. Ensure the component's services reference the `thonnas-network` alias (the real network name is project-scoped)

## Troubleshooting

### Services Won't Start

```bash
# Check logs
docker compose -f components/infra-docker/docker-compose.yml logs [service-name]

# Verify configuration
docker compose -f components/infra-docker/docker-compose.yml config
```

### Network Issues

```bash
# Recreate network (name is project-scoped; THONNAS_NETWORK_NAME overrides)
docker network rm "${THONNAS_NETWORK_NAME:-<project>-thonnas-network}"
docker compose -f components/infra-docker/docker-compose.yml up -d
```

### Port Conflicts

Check if ports are already in use:
```bash
# Windows
netstat -ano | findstr "3000"

# Linux/Mac
lsof -i :3000
```

## Compose-host and config

The **infra.container.compose-host** strategy (single-machine Compose for local dev and beta/EC2) keeps only `composeFile`, `workingDirectory`, and `publishedServices` in `thonnas-infra.json`. Git clone settings for EC2 deploy come from **thonnas-config** and are passed as env vars to the CDK/EC2 build script: `THONNAS_COMPOSE_GIT_REPO_URL`, `THONNAS_COMPOSE_GIT_BRANCH`, `THONNAS_COMPOSE_GIT_USERNAME`, `THONNAS_COMPOSE_GIT_PASSWORD_SECRET_NAME` (or `COMPOSE_*` variants). Set these in your config or environment when running infra plan/apply.

## Discovery-driven wiring

No wiring file: e2e-build discovers components that depend on this one and have `docker-compose.yml` (and optionally `docker-compose.override.yml`, `docker-compose.devtools.yml`). Run `npm run e2e-build` or `thonnas build` to produce:

- `generated/docker-compose.generated.yml` — include list + reverse-proxy service
- `generated/thonnas-infra.generated.json` — **only** `publishedServices` (generate-endpoints merges with base `thonnas-infra.json`)
- `generated/reverse-proxy-routes.txt` — route list (host|upstream|websocket); literal hostnames from e2e-build; mounted into reverse-proxy at runtime

Port conflict detection: if two components publish the same port, e2e-build fails with a clear error; fix by changing `default.endpoints.internal.default.port` or `strategies.runtime.ports` in one component's `thonnas-infra.json`.

## Internal Artifacts

| Artifact | Purpose |
|----------|---------|
| **scripts/e2e-build.ts** | Discovery-driven: finds components with compose files, builds publishedServices and routes, writes generated/ files. Run via `npm run e2e-build`. |
| **scripts/generate-endpoints.ts** | Merges `generated/thonnas-infra.generated.json` (publishedServices) into infra component when loading; outputs config/secrets. |
| **scripts/config/dockerSecrets.provider.js** | Used by `config-thonnas` for secret resolution. Reads `/run/secrets/*`, env vars, and `secrets/` files. |
| **docker-compose.override.yml** | Includes `generated/docker-compose.override.generated.yml`. Dev-only; Docker Compose auto-merges when present. |
| **reverse-proxy/entrypoint.sh** | Reads mounted `routes.txt` (host\|upstream\|websocket per line) and builds nginx config. Run `npm run e2e-build` with `THONNAS_ENV` and `THONNAS_ROOT_DOMAIN` so `generated/reverse-proxy-routes.txt` has literal hostnames and is mounted. |
| **--json-summary &lt;path&gt;** | Optional e2e-build flag: writes discovery summary JSON (debug only; not used by other scripts). |

## Install

Install via Thonnas CLI:

```bash
thonnas install @thonnas/infra-docker
```

Or add to `thonnas-package.json` dependencies and run `thonnas install`.

## Secret injection

`start.development.sh` runs `docker compose up` through `scripts/lib/with-secrets.js`. When `thonnas config resolve` left a `project/generated/config/secrets-injected.<env>` marker (the OS keychain serves secrets, so env files hold none), the helper:

1. Calls `thonnas config get --secrets --reveal` (using `THONNAS_BIN` when the CLI set it, else `thonnas` on PATH).
2. Exports `THONNAS_SECRET__<COMPONENT>__<VAR>` into the compose process environment only.
3. Adds `generated/docker-compose.secrets.generated.yml` (built by `e2e-build`, no values) so each service of a component receives the variables its `thonnas-secrets.json` declares.

If the marker exists and the secrets cannot be read, the start aborts with the reason; without a marker it starts as before after one warning. Values never reach argv, output or disk; `docker inspect` can show them (accepted for local development). Beta and production start paths are unchanged.

## Secret backends that run in containers

When the project selects a backend that itself runs in Docker (`THONNAS_SECRETS_BACKEND`, for example `localstack-secrets-manager`), the same helper first runs `thonnas config backend --env <env> --json`. If the backend declares prerequisites and is not ready, it:

1. Runs `docker compose ... up -d --wait --wait-timeout <n> <services>` for only those services, or the backend's start script when it has one (the AWS emulator needs its certificates and endpoint file generated). No secrets are in the environment of this step.
2. Then reads secrets and starts the rest as described above.

If a prerequisite does not start or become healthy, the start aborts with the backend id and service names and no other container starts. The budget is `THONNAS_PREREQ_TIMEOUT_SEC` (default 180 s), separate from the secret read timeout. An older CLI without `config backend` is treated as "no prerequisites".

## Testing

```bash
cd components/infra-docker
npm test
```

Runs the reverse-proxy, e2e-build, graph-compose, container-name, instance-script, instance-status and secret-injection tests.

## References

- [Docker Compose Include Documentation](https://docs.docker.com/reference/compose-file/include/)
- [Docker Compose CLI Reference](https://docs.docker.com/compose/reference/)
- [Thonnas Docker Rules](docs/rules/containerization-docker.md)


