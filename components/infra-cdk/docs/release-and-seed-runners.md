# infra-cdk: release and seed runners

How a component declares a release-time, seed-time, or rollback-time command for a managed
strategy binding, and what infra-cdk does with it generically. Design origin: FEAT-013 Phase 3
(see that feature's `feature.design.md`, Section 26) — a real bug found while trying to run
`dbmigrate-thonnas` against a private-subnet RDS instance from a bare CI-runner step.
**Implemented in FEAT-013 Phase 3.5** (`phases/phase-3.5/`) and corrected in **FEAT-013
Phase 3.6** (`phases/phase-3.6/`, Section 26.8) after Phase 3.5's own first live re-proof
attempt found the release runner had no project files to run `releaseCommand` against; this
doc now describes the real mechanism, not a forward-looking design.

## The problem this solves

`thonnas release`'s aggregator already resolves one job per installed package per its
currently-active strategy binding. Today most bindings for VPC-private managed resources
(`rds-postgres`, and anything shaped like it) report "apply-only, release is a no-op" — there
was no generic way for a component to say "run this command, with network access to the
resource this binding created" at release time.

AWS IAM authentication (`identity.assume`/OIDC) and VPC network reachability are independent.
A CI job with a perfectly valid assumed role still cannot open a TCP connection to a
private-subnet RDS/DocumentDB/ElastiCache instance — there is no route from outside the VPC,
and the resource's own security group only trusts traffic from specific other security groups
inside the VPC. Anything that needs to *run a command* against a VPC-private managed resource
(migrations, seeding, one-off admin scripts) has to execute *inside* the VPC, not on the
runner.

## Declaring a release/seed/rollback command

Under `extras` on any strategy block in a component's own `thonnas-infra.json` (not just
`relational` — this is generic across every managed strategy kind). **Nested under `extras`,
not a top-level sibling of `key`** — this matches how every other implementation-specific
strategy field already flows through `ctx.extras` into the release path (see
`src/release/load-target.ts`'s `StrategySlot`, which only ever reads `.key`/`.extras`
generically; a field placed as a bare sibling of `key` is invisible to release-time code):

```json
{
  "staging": {
    "strategies": {
      "relational": {
        "key": "infra.db.relational",
        "extras": {
          "engine": "postgres",
          "releaseCommand": "thonnas db-migrate up --db dbt-postgres --env \"$THONNAS_ENV\"",
          "seedCommand": "thonnas db-migrate seed --db dbt-postgres --env \"$THONNAS_ENV\"",
          "rollbackCommand": "thonnas db-migrate down --db dbt-postgres --env \"$THONNAS_ENV\""
        }
      }
    }
  }
}
```

All three fields are optional plain shell strings. None declared → the binding stays the
exact no-op it was before this mechanism existed. The component declares *what* to run; it
never knows or cares *how* or *where* infra-cdk actually runs it — no ECS, no Fargate, no AWS
SDK calls belong in a component's own files (`src/release/release-runner-commands.ts` reads
these directly off disk at `infra apply` time purely to decide whether the release runner
needs to exist at all; `src/release/run-task-dispatcher.ts`'s `readReleaseRunnerCommand` reads
them off `ctx.extras` at release time).

## What infra-cdk does with these, generically

Implemented in `src/release/bindings.ts` (`executeRelease`/`executeRollback`, gated by the new
`MANAGED_RUNNER_BINDINGS` set) and `src/release/run-task-dispatcher.ts`:

1. `rds-postgres`/`docdb`/`elasticache-redis` are the three bindings this applies to today
   (`MANAGED_RUNNER_BINDINGS` — the VPC-private managed kinds with an existing `*ToEcs`
   credential-injection edge). If the active strategy block declares `releaseCommand`,
   dispatch it via the release runner (below); with none declared, the binding stays exactly
   the pre-existing no-op. `thonnas release --dry-run`'s job list (`classifyReleaseForContext`)
   shows the real declared command instead of the generic "apply-only" message, so it can
   never drift from what a real run would do.
2. If `releaseCommand` succeeds and the environment is not `production`, and `seedCommand` is
   declared, dispatch it the same way, after `releaseCommand` completes. Never before — seed
   data cannot be written into tables a migration hasn't created yet. This mirrors the
   existing local dev convention (`db-migrate init` → `up` → `seed`, see e.g. `dbt-postgres`'s
   own `docker-compose.yml` init container).
3. `rollbackCommand`, if declared, dispatches through the identical mechanism on
   `executeRollback`.
4. The dispatched command's real exit code and captured output become this binding's release
   job result — a failed migration or seed fails `thonnas release` the same way a failed
   `infra apply` already does. No special-casing.

## The release runner itself

One shared, generic resource per project+env — not one per binding, not one per command.
Implemented in `src/stacks/release-runner-stack.ts` (`ReleaseRunnerStack`), wired into
`src/cdk/runtime.ts`:

- A single ECS Fargate task definition (family `${env}-release-runner`,
  `releaseRunnerFamily()`), created as part of `infra apply` whenever
  `detectDeclaredManagedKinds()` (`src/release/release-runner-commands.ts`) finds at least one
  component declaring a command anywhere in the project — zero resources, zero cost, for any
  project that doesn't opt in. **A project with no app component needing Fargate at all**
  (e.g. just `dbt-postgres`, no managed-host api/worker — the exact shape of FEAT-013 Phase 3's
  own live-proof attempts) still gets an ECS cluster: declaring a command now also sets
  `EnvProfile.allowFargate` (`buildEnvProfile`'s new `needsReleaseRunner` parameter), not just
  an app component's own runtime needing it.
- The release-runner image: `docker/release-runner/Dockerfile`, a direct generalization of
  `dbt-postgres`'s own `Dockerfile.init` (Node + `psql` + `bash`/`curl`/`git`). The `thonnas`
  CLI is baked into the image at a pinned `THONNAS_CLI_VERSION` build arg (default `0.3.0`,
  matching the install script's own documented default) — **not** installed fresh on every
  `RunTask` dispatch; Phase 3.5's own first live re-proof measured ~4 minutes of pure, wasted
  latency doing exactly that on every invocation. Built and pushed via CDK's own
  `DockerImageAsset` as part of `cdk deploy` — a deliberate divergence from this codebase's
  usual "pause image now, real image pushed at release time" pattern (`ecs-service-stack.ts`),
  appropriate here because this is a fixed utility image, not a per-project app image that
  changes with each `thonnas release`.
- The actual command is passed as a **container command override at `RunTask` time**
  (`run-task-dispatcher.ts`'s `dispatchReleaseRunnerCommand`, via `sh -c "<command>"`) — never
  baked into the task definition. This is what makes one task definition reusable across every
  binding's `releaseCommand`/`seedCommand`/`rollbackCommand`, not just Postgres's.
- Security groups: the runner gets its own dedicated SG
  (`${env}-release-runner-ecs-sg`, `releaseRunnerSecurityGroupName()`), added as *just another
  `ecsPeers` entry* wherever `RelationalToEcsStack`/`DocumentToEcsStack`/`CacheToEcsStack` are
  instantiated in `cdk/runtime.ts` — reusing the exact same ingress-granting mechanism real
  managed-host app tasks already get, scoped only to the specific binding kind(s) that actually
  declared a command (never blanket-added to every edge).
- Connection details (host/port/username/password) reach the dispatched command exactly the
  way `RelationalToEcs` (or the equivalent construct for other binding kinds) already injects
  them into real app tasks — the release runner's task definition is just another peer in that
  same mechanism, not a second credential path.
- `run-task-dispatcher.ts` resolves cluster/subnets/security-group by naming convention plus
  direct EC2/ECS API calls at release time (`wiringClusterName`, a VPC tagged `Name={env}-vpc`,
  CDK's own `aws-cdk:subnet-type=Private` subnet tag, the SG's own `group-name`) — the same
  resolve-by-convention style `ecs-fargate.ts` already uses, never a stored ARN or SSM lookup.
  `thonnas release` calls `RunTask`, polls via `waitUntilTasksStopped`, relays the exit
  code/log group back — synchronous from the CI job's point of view, same as every other
  `thonnas release`/`infra apply` step.

## Getting the deploying project's own files into the release runner

A bare Fargate container starts with none of the deploying project's files — `releaseCommand`
(e.g. `thonnas db-migrate up --db dbt-postgres`) needs the project's own `thonnas-infra.json`,
migration files, and installed libs to mean anything. Resolved in FEAT-013 Phase 3.6
(Section 26.8), after the first live re-proof attempt failed with `dbmigrate-thonnas not
found` for exactly this reason:

- `run-task-dispatcher.ts`'s `resolveGitContext` runs `git remote get-url origin` and
  `git rev-parse HEAD` **against the dispatcher's own checkout** (a CI runner, or an operator's
  own machine — always a real git checkout already, since that's what's running `thonnas
  release` in the first place) and fails closed (`dispatch-failed`) before ever calling
  `RunTask` if that checkout isn't a real git repo with an `origin` remote. The resolved
  `GIT_REMOTE_URL`/`GIT_REF` are passed as `containerOverrides[].environment` entries —
  resolved locally, never guessed or re-derived inside the container.
- `GITHUB_TOKEN`/`THONNAS_REGISTRY_AUTH_TOKEN` are relayed from the dispatcher's own
  `process.env` the same way, when set — never minted or looked up by infra-cdk itself. The
  CI runner (or operator's shell) is expected to already have both; this mechanism is a
  passthrough, not a new credential source.
- `docker/release-runner/entrypoint.sh` (run before every dispatched command, via `exec "$@"`
  at the end) clones `GIT_REMOTE_URL` at `GIT_REF` into `/workspace/project` — a shallow
  `git init` + `git remote add` + `git fetch --depth 1` + `git checkout FETCH_HEAD`, which
  works uniformly whether `GIT_REF` is a branch, tag, or raw commit SHA (unlike `git clone
  --branch`). If `GITHUB_TOKEN` is set and the remote is `https://github.com/...`, it's
  injected into the clone URL as `x-access-token`; otherwise the clone falls back to
  unauthenticated (fine for a public remote, a clear git error otherwise).
- Then `thonnas lib ci` — **not** `thonnas lib install`. `lib ci` recopies exactly the
  locked lib versions from `thonnas-package-lock.json` and never writes the lock or
  `thonnas-package.json` and never touches `components/`/`modules/` — the deploy-time-only,
  read-only half of lib management. `lib install` is an author-time flow (it can add
  components/modules too) and is deliberately never run inside the release runner.
  `.thonnas/libs/` is gitignored in every Thonnas project, so the git clone above and `lib ci`
  are complementary steps, not alternatives — the clone gets the project's own files, `lib ci`
  gets its locked dependencies (like `dbmigrate-thonnas`).

## Adding this to a new binding type

Everything above is generic and built once. A brand-new binding type (say, a future
`infra.db.document` binding for a different document store) needs to supply exactly two
things it already has to supply today regardless of this mechanism:

| Already required today | Reused here for |
|---|---|
| The binding's own security group | Attached to the release runner when this binding declares a command (via `ecsPeers`) |
| The binding appearing in `MANAGED_RUNNER_BINDINGS` (`bindings.ts`) and `STRATEGY_KEY_TO_KIND` (`release-runner-commands.ts`) | Routes the binding's `executeRelease`/`executeRollback` through the shared dispatcher, and lets `allowFargate`/`ecsPeers` detection see it |

If a binding already has real app tasks running against it via some `*ToEcs` construct (as
`docdb`/`elasticache-redis` already do), adding `releaseCommand`/`seedCommand`/
`rollbackCommand` support for it is the two-line addition above, not new infrastructure.

## Verifying a release/seed/rollback command actually ran

- `thonnas release --dry-run`'s job list (`classifyReleaseForContext`) shows the real declared
  command for a binding, or the generic apply-only message if nothing was declared — never
  guesses.
- Dispatched path: `thonnas release`'s log names the `RunTask` task ARN; the task's own
  CloudWatch log group is named after the shared release-runner task definition
  (`release-runner`) for that project+env.
- **Structured dispatch-vs-command distinction** (resolves this doc's own former open
  question): `run-task-dispatcher.ts`'s `ReleaseRunnerDispatchResult.outcome` is one of
  `dispatch-failed` (RunTask itself failed, the network/SG/cluster couldn't be resolved, or the
  container never reported an exit code at all — e.g. `CannotPullContainerError`),
  `command-failed` (the container ran and exited non-zero — the dispatched command's own
  failure), or `succeeded`. A failed migration reads differently in the logs than a release
  runner that couldn't even start.

## Local verification note (LocalStack)

LocalStack's community edition (the instance this project already runs for Secrets Manager
verification) does **not** emulate ECS or EC2 at all — confirmed directly via its own
`/_localstack/health` endpoint, where neither service appears even as `"disabled"`. A real
`RunTask` dispatch cannot be exercised against it. Verified instead via: (1) a real `cdk synth`
of the whole app (`src/stacks/release-runner-stack.test.ts`, using the same `createCdkApp`
harness `relational-to-ecs-stack.test.ts` already uses) — proves the construct, the
`allowFargate` fix, and the `ecsPeers` wiring are all correct; (2) a comprehensive
mocked-AWS-SDK unit suite for the dispatcher itself
(`src/release/run-task-dispatcher.test.ts`) covering every real outcome branch. The actual live
`RunTask` dispatch against a real AWS account is proven in FEAT-013 Phase 3.5's own live
re-proof (see `phases/phase-3.5/` in `thonnas-cli`'s FEAT-013 session).

## Resolved from this doc's earlier "Open questions"

- **Release-runner image provenance**: generalized `dbt-postgres`'s own `Dockerfile.init`
  (above), not a separate from-scratch image.
- **Observability**: resolved above (dispatch-failed vs. command-failed vs. succeeded).
- **Rollback**: resolved above — `rollbackCommand` routes through the identical mechanism as
  `releaseCommand`/`seedCommand`.
- **Project context inside the release runner** (Phase 3.6): resolved above — git checkout at
  the deploying ref, `thonnas lib ci`, CI-provided token passthrough, CLI baked into the
  image.

