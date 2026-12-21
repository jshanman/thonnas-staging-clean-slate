# Local instances (parallel worktrees)

Several checkouts or worktrees of one Thonnas project can run their local stacks on the same machine
at the same time. Each checkout gets an **instance**: a stable name that every local runtime uses to
keep its resources (compose project, network, volumes, containers) apart from the other checkouts.

> Status (FEAT-016 Phase 4): identity, the machine registry, the script environment, host-port
> reservation, stop/release/reclaim and local proxy URLs are in place. Components that declare a port manifest get
> collision-free host ports per checkout.

## Quick start

Nothing to configure. Use the same commands in every checkout:

```powershell
thonnas start      # first checkout keeps the default ports; later ones get free ports automatically
thonnas stop       # stops the stack, keeps the name and ports for the next start
thonnas stop --release   # also frees the name and ports
```

## What the CLI provides

For every script it spawns for `start`, `run`, `build`, `setup` and `test`, the CLI sets:

| Variable | Meaning |
|---|---|
| `THONNAS_INSTANCE` | The checkout's instance name. Use it for any runtime resource name (compose `-p`, network, volumes). |
| `THONNAS_INSTANCE_PRIMARY` | `true` for the instance that owns the plain project name; `false` otherwise. |

For every port a component declares in its port manifest, a later checkout also receives that port's variable
(for example `API_HOST_PORT=8180`) when the allocated port differs from the default; see
[Host ports](#host-ports). `stop` and `db-migrate` receive the same variables only if the checkout is already registered. Cloud
`infra` commands never receive them. Config derivation reads them (it never allocates) only for the `development` and `local`
environments, so derived local URLs can follow the checkout's reverse proxy port; see [URLs through the proxy](#urls-through-the-proxy).
`THONNAS_PROJECT_NAME` is **not** changed:
it also names AWS stacks, so it must stay the same for every checkout.

## Naming

- The **first** checkout registered for a project keeps the plain project name (for example
  `thonnas-marketplace`), so existing single-checkout setups see no change.
- Later checkouts get `<project>-<6 hex chars of a hash of the project path>`.
- Names are lowercase letters, digits, `_` and `-`, start with a letter or digit, and are at most 50 characters.
- Override with `THONNAS_INSTANCE` in the environment or in `project/config.json`
  (`{ "default": { "THONNAS_INSTANCE": "my-stack" } }`). The environment wins.
- A checkout whose plain name is already used by a running stack from another path (for example one
  started before this feature) is registered under the hashed name instead.

## Environment variables

| Variable | Read by | Meaning |
|---|---|---|
| `THONNAS_INSTANCE` | CLI (you set it), scripts | Explicit instance name for this checkout; wins over the derived name. Also settable in `project/config.json`. |
| `THONNAS_INSTANCE_PRIMARY` | scripts (the CLI sets it) | `true` when the instance owns the plain project name. |
| `THONNAS_HOME` | CLI | Absolute directory for `instances.json`; default `~/.thonnas`. Tests and CI use it to stay isolated. |
| `THONNAS_PORT_RANGE` | CLI | `<start>-<end>` range the allocator scans when a default port is not available; default `20000-29999`, bounds 1024-65535. A malformed value is an error. |
| the port variables of your manifest (for example `API_HOST_PORT`) | CLI (you may set them), scripts | A value you set in the environment is kept and reserved; otherwise the CLI sets it for checkouts whose port moved. |

An override is **sticky**: once a checkout is registered under an override, removing `THONNAS_INSTANCE` later keeps
that name. Run `thonnas stop --release` in that checkout to start over.

## When the registry is unusable

If `instances.json` cannot be written, is corrupt, or was written by a newer thonnas (exit code 11), commands that
used to work (`start`, `build`, `run`, `setup`, `test`) print one warning and continue without an instance name,
so a read-only home directory on CI or EC2 cannot break them. Parallel checkouts may then collide until it is fixed.
A registry lock held by a live process for more than 30 seconds (exit code 10) and an invalid `THONNAS_INSTANCE`
still stop the command. `stop` and `db-migrate` never fail because of the registry.

The CLI looks the instance up once per process, so a `thonnas build` over many components takes the lock once.

## The registry

`instances.json` lives in the thonnas home directory (`~/.thonnas`, or the absolute path in
`THONNAS_HOME`). It maps each normalized real project path to its instance record. Writes are atomic and
keep a `instances.json.bak` copy; a lock (`instances.lock`) serializes concurrent starts. Only the
instance registry honors `THONNAS_HOME`; the login token and `params.json` keep their locations.

## For component authors: opting in

Declare the contract in the component's `thonnas-package.json`:

```json
"thonnas": {
  "local_instance": {
    "status_hook": "scripts/instance-status.sh",
    "port_manifest": "generated/host-ports.json",
    "footprint_mb": 2048
  }
}
```

All keys are optional and paths are relative to the component.

### Status hook

`bash <status_hook> --instance <name> --root <project root>`; the exit code tells the CLI whether the
name is already in use:

| Exit | Meaning |
|---|---|
| 0 | Nothing is running under that name |
| 1 | A stack with that name is running for this root |
| 2 | A stack with that name is running for a different root (the checkout will not claim the plain name) |

A missing script, a timeout or any other failure counts as 0, so a broken hook never blocks a start.

**`--ports` (optional).** `bash <status_hook> --instance <name> --root <project root> --ports` prints, one per line, the host
ports the running stack of that root holds, and only when the exit code is 1 (nothing when no stack of this root runs or another
root holds the name). The CLI uses the list to know which ports its own running stack holds, so it does not probe them or assume
the manifest defaults, for example after the registry was lost. A hook that does not support the flag (it fails or prints
nothing useful) is treated as "cannot say": the CLI then trusts the first candidate of a running stack, as it did before the flag.

### Rules for runtime resource names

- Derive compose project, network and volume names from `THONNAS_INSTANCE`, falling back to the project
  name when it is unset.
- Do not hardcode `container_name`; two instances cannot both create it. Add a network alias if another
  service reaches the container by that name.
- Do not put a `networks:` block in an override file that is merged with a file already declaring it.

## Stop, release and cleanup

- **`thonnas stop` keeps the reservation.** The stack, its network and (with `--reset`) its volumes and images are removed by the
  component's own stop script; the checkout keeps its name and ports, so a restart reuses the same ports. Volumes persist across
  stop and start; only `thonnas stop --reset` removes them.
- **`thonnas stop --release`** frees this checkout's reservation (name and host ports) after every stop script succeeded. If a stop
  script fails nothing is released. A checkout that was never registered prints "Nothing to release" and exits 0. `--release` and
  `--reset` can be combined. Other checkouts are never touched.
- **Deleted checkouts are reclaimed automatically.** When a command allocates ports, reservations whose project folder no longer
  exists and whose stack runs nothing are removed, and the instance names are printed. "Runs nothing" is asked of the components'
  status hooks; with no hook to ask, the record is kept. Reclaim also runs once more, and allocation is retried, when the port range
  is exhausted before the command fails with exit code 12.
- **A failed start does not keep new ports.** If a start (or run) script fails, the ports that command reserved for the first time
  are dropped, except ports the running stack already holds (reported by the hook's `--ports`). Ports reserved by earlier runs stay.
- **Looking at the registry.** There is no listing command; read `$THONNAS_HOME/instances.json` (default `~/.thonnas/instances.json`).
  The file is keyed by the normalized root path; each record has `instance`, `project`, `primary`, `ordinal`, `createdAt`,
  `lastUsedAt` and per-key `ports`, `bind` and `defaults`. Use `--verbose` to see each probe.
- **Live check (manual).** `bash test/live/two-roots-allocated-ports.sh [--step generate|start|release|exhaust|concurrent|repeated-installs|all]` runs the real
  `e2e-build` in a scratch project and starts real stacks on Docker to check allocation, stop, release, reclaim and a registry wipe.
  The `concurrent` step creates `CONCURRENT_COUNT` git worktrees of the scratch project (default 3, at least 2; needs git) and starts
  them at the same moment. It fails unless the starts overlap, then checks that there is exactly one primary, that names, ports,
  networks, containers and named volumes are distinct and per instance, that each stack answers on its own ports, and that the
  derived URLs carry each checkout's proxy port. A plain stop of one leaves the others running, a second concurrent round reuses
  the same names, ports and volumes, and `stop --release --reset` leaves no container, network, volume, record or worktree.
  It needs the built CLI, Docker with compose v2 and the busybox and nginx images, and removes everything it creates. It is run by
  hand before a review, on Windows (Git Bash) and on Linux, never on both at once because they share one Docker daemon; it is not
  part of CI.
  The `repeated-installs` step writes one component three times into the scratch project (a plain install and the aliases `one` and
  `two`), builds it, starts it in one checkout and then in two worktrees at the same moment: every install answers on its own web
  and loopback debug port, no port or volume is shared, and the bad shapes (a literal port, a fixed container name, a shared volume
  name, two aliases that derive one variable, an install missing from the graph) fail the build.
- **No new exit codes** were added for any of this: failures that need attention are warnings, and the existing 10, 11 and 12 remain.

## Installing a component more than once

One component can be installed several times into one project (for example `api-nest`, `api-nest-custom-name-1` and
`api-nest-custom-name-2`, each a directory under `components/` with its own `thonnas.alias`). The CLI needs no setting for this:
infra-docker gives every aliased install its own host-port variables (`<ALIAS>_<VAR>`) and defaults when it builds, writes each as
a separate key of the port manifest, and the allocator reserves each key like any other port. The first install keeps its plain
variable names. A literal port, a fixed container name or a named volume that two installs would share makes the build fail for
a component installed more than once. Rerun `thonnas infra graph` after adding an install. How to write a component for this is
in the infra-docker README ("A component installed more than once"). When an install is removed, its keys leave the reservation
on the next start; when one is added, the other installs keep their variables and ports.

## Host ports

A component lists the host ports it publishes in a **port manifest**, a JSON file it generates (infra-docker writes
`generated/host-ports.json` on every build). The CLI never reads any runtime's own files; it only reads this manifest.

```json
{
  "schema_version": 1,
  "ports": [
    { "key": "API_HOST_PORT", "default": 8080 },
    { "key": "DEBUG_PORT", "default": 9229, "bind": "127.0.0.1", "label": "api" },
    { "key": "LITERAL_DB_5432", "default": 5432, "remappable": false }
  ]
}
```

| Field | Meaning |
|---|---|
| `key` | Upper-case env var the component already reads (for example in `"${API_HOST_PORT:-8080}:8080"`) |
| `default` | The port used when no instance claims a different one |
| `bind` | IPv4 address the port is published on; default `0.0.0.0`. An allocated port keeps the same exposure |
| `remappable` | `false` for a literal port with no env var; the CLI cannot move it, so a later checkout gets a one-time warning and may clash |

A JSON schema is at `src/config/schemas/thonnas-port-manifest.schema.json`.

**Allocation rules** (run once per process, under the machine lock, whenever a command that starts or builds a stack runs):

1. A value you set in the environment for the key is kept and reserved.
2. A port this checkout already reserved is kept; it is not probed again, so a running stack is never moved.
3. The first registered checkout (the primary) tries the default. Later checkouts try `default + 100 * ordinal`, then scan the range.
4. A candidate must not be reserved by another checkout and must be free to bind on its interface (the declared address, `0.0.0.0` and `127.0.0.1` are checked) and nothing may accept a connection on it over IPv4 or IPv6 loopback. The connection check matters on Windows with Docker Desktop, where a container-published port can still be bound by another process.
5. At most 200 ports are probed per key and 10 seconds in total. If a key still has no port, the command fails with exit code 12 and lists the keys.

The reservations live in the registry (`ports`, `bind` and `defaults` per instance). A port variable is exported to scripts only
when its value differs from the default, so the primary checkout receives nothing extra and behaves as before. The reservation is
refreshed on every `start`, `build`, `run`, `setup` and `test` when a manifest adds, changes or drops a key. A manifest that is missing,
unreadable or invalid produces one warning and keeps the previous reservation.

**Limits.** A port a user sets in a checkout's `.env` file is not visible to the CLI, so for a later checkout the allocated
value (set in the environment) wins over the `.env` value. Set the port in the environment instead when you need a fixed value.
Between the probe and `docker compose up` another process can still take a port; the compose error is shown and a re-run probes again.

**Memory.** If `footprint_mb` is declared, the CLI warns once when the declared memory is more than the free memory. It never blocks a start.

## URLs through the proxy

When the reverse proxy is published on a port other than 80 (`REVERSE_PROXY_HOST_PORT`, allocated like any other port), local
external URLs derived for `development` and `local` carry that port, for example `http://api.localhost:20001`, so they reach this
checkout's proxy and not another one's. Only http endpoints on `localhost` or `*.localhost` with no port or port 80 change; https,
other hosts and explicit ports stay as written. Deployed environments are never affected.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| exit code 10 | Another thonnas process holds `instances.lock`. Wait for it, or remove the lock if no thonnas process runs. |
| exit code 11 | `instances.json` is unreadable, corrupt (the `.bak` copy holds the previous write) or newer than this CLI. Start and build commands warn and continue; fix the file or home directory. |
| exit code 12 | No free port in `THONNAS_PORT_RANGE`. Stop or release unused checkouts (`thonnas stop --release`), or widen the range. `--verbose` shows each probe. |
| Plain name taken by an older stack | A stack started before this feature holds the plain name for another path, so this checkout gets the hashed name. Stop the old stack to let a new checkout take the plain name. |
| A deleted checkout is not reclaimed | Reclaim needs the folder and its parent to be gone and the status hooks to report nothing running. A stack still running for that root blocks it; stop it first. |
| A port clashes anyway | Literal ports (`remappable: false`) cannot be moved, and another process can take a port after the probe. The compose error is shown; re-run to probe again. |

## Errors

| Exit | Error | When |
|---|---|---|
| 10 | `InstanceLockError` | The registry lock is held by a live process for longer than the wait limit |
| 11 | `InstanceRegistryError` | `instances.json` is unreadable, malformed, newer than this CLI, or cannot be written |
| 12 | `PortRangeExhaustedError` | No free port was found for one or more keys within the range, the probe cap or the time budget |

`THONNAS_HOME` must be an absolute path. An invalid `THONNAS_INSTANCE` is rejected before any docker command runs.

