# infra-cdk

`infra-cdk` converts tech-agnostic `thonnas-infra.json` declarations into AWS-ready deployment intents. Phase 1 focuses on:

1. **Collector** – validates & merges infra intents from every component.
2. **Secrets** – file-backed secrets provider stored under `.thonnas/secrets/.env.<env>`.
3. **Planner CLI integration** – `thonnas infra plan --env <env>` prints deployment intent + secret summaries and writes `generated/<env>/deployment-intents.json`.

Phase 2 adds a **strategy registry** that maps abstract requirements (`infra.container.cluster`, `infra.db.relational`, etc.) to single-AZ AWS constructs and seeds derivative resources (per-service ECR repositories, IAM roles, security groups, and CloudWatch log groups). Engine variants (e.g., Postgres vs Aurora Postgres) are supported, along with hostname + routing metadata for ALB host-based routing. Phase 3 extends the pipeline with a dependency graph builder that deduplicates shared resources (VPC, ALB, ECS cluster) per environment and emits a DAG describing all nodes/edges for downstream CDK synthesis.

## Usage

- `npm run build` – compile TypeScript to `dist/`
- `npm run lint` – lint sources
- `npm run infra:plan -- --env beta [--root-domain thonnas.local] [--image-tag latest] [--git-tag v1.2.3] [--deploy-slug my-slug] [...]` – run the planner only
- `npm run infra:apply -- --env beta [...]` – plan + `aws-cdk deploy`
- `npm run infra:destroy -- --env beta [...]` – plan + `aws-cdk destroy`
- `npm run infra:identity-assume -- --env beta` – GitHub OIDC → IAM role, or no-op when the default AWS chain already works

These `infra:*` scripts are what the global `thonnas infra` commands invoke per provider component. **Shared** Thonnas flags (`--env`, `--root-domain`, …) are forwarded to every provider. **CDK-specific** flags are passed via npm-style `--infra-cdk:<name>=<value>` on `thonnas infra *` (see Thonnas CLI README); the provider script receives them as `--<name> <value>` (e.g. `--region`, `--account-id`).

### What `destroy` deletes

A **full** destroy (no `--strategies` / `--target-component`) owns the whole environment, not just what the local project synthesizes today:

- **Stack discovery.** `apply` tags every stack with `thonnas:env` (plus `thonnas:project` / `thonnas:deploy-slug` when set). `destroy` lists CloudFormation and takes every stack carrying this env's tags, plus untagged stacks whose name matches this env's prefix (stacks from before tagging). Stacks the plan left out of the synth as *blocked*, and stacks the project no longer declares, are deleted directly; the latter are reported loudly first. In production an untagged, name-matched stack is only reported.
- **Order.** Stacks are deleted importers-first (from `ListImports`), and a stack that fails is retried once after the rest. If `cdk destroy` itself fails partway, the remaining stacks are deleted the same way. A stack that still will not delete fails the command with its `DELETE_FAILED` reasons.
- **Termination protection.** Lifted (and logged) for non-production envs. Production refuses and names the stacks.
- **Verification.** After the stacks are gone, `destroy` checks the database APIs and fails if any database created by this env still exists.

Protected resources (`protect.fromDelete` → `DeletionPolicy: Retain`) are never deleted by a plain destroy. If any that lives in the env's VPC exists, a full destroy **refuses before deleting anything** and lists them, because they would keep billing and block the networking stacks. The caller then chooses:

| Flag (`thonnas infra destroy --infra-cdk:<flag>`) | Deletes | Notes |
|---|---|---|
| *(none)* | stacks only | refuses if protected VPC resources exist |
| `purge=true` | retained secrets, EC2 instances and their EBS volumes, ECR repositories (with their images), log groups, this env's config secrets | never databases; refused for prod |
| `purge-data=<env>` | protected RDS instances and DocumentDB clusters, **no final snapshot** | value must equal `--env`; refused for prod; independent of `purge`; only databases whose stack carries this project/env/slug's `thonnas:*` tags |

Ownership is exact, not "any thonnas stack": a tagged stack is this env's only if `thonnas:project`, `thonnas:env` and `thonnas:deploy-slug` all equal this run's. The project tag is the resolved project name (`THONNAS_PROJECT_NAME`, `project/config.json`, else the `thonnas-package.json` name), so projects that deploy without a stack-name prefix are still told apart. If a stack this project would name is tagged for a different project, env or slug, destroy refuses before touching anything. `purge-data` also refuses when no project name can be resolved.

Neither flag searches the account: both act on resources a stack of this env still owns when destroy starts, plus, for `purge` on a full destroy, config secrets under `{project}/{env}/…` and retained log groups / ECR repositories whose stack is already gone (an earlier destroy without `purge`, a destroy that failed partway, a rolled-back create). Those are looked up under this deployment's own name prefix and deleted only if they carry this run's `thonnas:project`, `thonnas:env` and `thonnas:deploy-slug` tags and no live stack manages them; untagged ones are reported, not deleted. A database in a stack without those tags (matched by name only, including stacks applied before tagging existed) is never deleted; destroy refuses and names it. Run `apply` once to tag a pre-existing env. A database whose stack is already gone is reported by the final check, not deleted.

A full destroy without `purge` ends by listing what it left in no stack (config secrets, log groups, ECR repositories): re-run with `purge` to remove them, or, in production where `purge` is refused, use the delete commands it prints. If some stacks could not be deleted, the leftovers of the stacks that were deleted are still cleaned up before the command fails.

**Deploy slugs share an env.** Every deploy slug of a project+env deploys into that env's Networking and Wiring stacks (VPC, ECS cluster, ALB, Cloud Map namespace). Per-deployment names carry the slug: resources are `{env}-{slug}-…`, Service Connect / Cloud Map names are `{slug}-{component}` (the unslugged env keeps `{component}`), and hostnames carry the slug: the default pattern is `{deploy-slug}.{env}.{component}.{rootDomain}`, so the slug is its own leading label (`feat1.beta.web.example.com`) and drops out with its separator when there is no slug (`beta.web.example.com`). In production `{env}` resolves to nothing as well, in every hostname pattern including `website_domain`, so the host is the bare `web.example.com`. These are defaults: a `domain` in a component's `thonnas-infra.json` (under `default`, or under an env to override it for that env) is used as written, and may name the host itself instead of `{component}` (`{deploy-slug}.{env}.web.{rootDomain}` for a component called `web-angular`). A custom pattern places the slug with `{deploy-slug}`; one that omits it gets the slug prefixed to its first label (`feat1-staging-api.example.com`) so it still cannot collide with the unslugged env. An empty slug adds no segment and no separator. The shared Networking and Wiring stacks carry no `thonnas:deploy-slug` tag, so a slugged apply does not re-tag the VPC or load balancer. On a compose-host env (beta) each slug gets its own host stack, instance, data volume and DNS records when the strategy's `composeHostScope` is `git-tag` (what `infra-docker` declares); a published service's hostname follows the same slug rule (`feat1.beta.web.example.com`), and a compose host with no declared published services gets no DNS record (none is named after the infra component). The host reads its clone credential from `{project}/{env}/{slug}/infra-cdk/GIT_CLONE_PASSWORD`, so each slug needs that secret before its first apply. A host attaches the data volume of its own stack, never a same-named volume left by an earlier destroy or failed create. Names that are unique per account rather than per VPC or cluster also carry the project (`{project}-{env}[-{slug}]-…`): ECS task definition families, scheduled-job and signed-URL Lambda functions, schedules, Redis replication groups and the edge NLB (shortened with a hash where the service's limit is tight); a fleet's launch template is named after its stack. Applying this version to a deployment created before it renames those resources, which replaces them.

**Re-apply after a failed create.** Log groups and ECR repositories are retained with fixed names, so a rolled-back first create leaves them behind; `plan`/`apply` detect ones no live stack manages and adopt them instead of failing with "already exists".

To keep a data store, destroy around it with `--target-component` / `--strategies`.

## Testing

`npm run test` runs the Jest unit/integration suite (strategy resolution, the dependency graph builder, CDK stack synthesis assertions via `aws-cdk-lib/assertions`, and the identity/OIDC modules). Most tests are pure/offline; a few integration tests under `src/stacks/*.integration.test.ts` require Docker and are skipped automatically when it isn't available.

### Federated runner identity (GitHub OIDC)

CI must not store static `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` in GitHub Secrets. `identity.assume` runs **before** `config.resolve`.

1. **One-time account bootstrap (laptop, admin/SSO):** run `thonnas config setup --env beta` so it prompts for non-secret `INFRA_CDK_GITHUB_ORG` and `INFRA_CDK_GITHUB_REPO` (GitHub owner and repo name). Those values are stored on the **consuming project** (`project/config.json` + `components/infra-cdk/.env.{env}`), not in this published package. Then `thonnas infra bootstrap --env beta` (or `thonnas infra apply --env beta`) from a machine that already has AWS credentials. That creates a deploy role trusted for this repo/env. If GitHub's OIDC IdP already exists in the account, apply **imports** it instead of creating a second provider (`EntityAlreadyExists` cannot be caught as CloudFormation success). The IdP is **retained** on `infra destroy` because it is account-wide. Copy `DeployRoleArn` into `project/config.json` as `INFRA_CDK_DEPLOY_ROLE_ARN` if apply did not write it. Optional: set `INFRA_CDK_OIDC_PROVIDER_ARN` to skip the IAM list lookup.
2. **GitHub-hosted runner:** the adapter enables OIDC (`id-token: write`). `thonnas infra identity assume --env "$THONNAS_ENV"` exchanges the GitHub JWT for that role and exports a session for later steps. `thonnas config resolve` then reads named secrets from Secrets Manager using that session.
3. **Local SSO / instance role:** if `aws sts get-caller-identity` already works, assume **no-ops** (exit 0) even when the role ARN is empty.

Do **not** paste AWS keys into GitHub. Laptop `config setup` may still collect keys for **local** plan/apply; that path is not used by federated CI.

Federation config is empty in **development**; OIDC stacks are not synthesized for that env.

These `infra:*` scripts are what the global `thonnas infra` commands invoke per provider component. **Shared** Thonnas flags (`--env`, `--root-domain`, …) are forwarded to every provider. **CDK-specific** flags are passed via npm-style `--infra-cdk:<name>=<value>` on `thonnas infra *` (see Thonnas CLI README); the provider script receives them as `--<name> <value>` (e.g. `--region`, `--account-id`).

### Provider CLI Contract

`infra-cdk` declares the `infra.cdk` strategy in `thonnas-package.json` and exposes the required npm scripts via the `thonnas.infra_provider` block. Any component that implements a two-segment `infra.{tool}` strategy must:

1. Define `thonnas.infra_provider.plan|apply|destroy` inside `thonnas-package.json`.
2. Implement matching npm scripts in `package.json`.
3. Support the shared Thonnas flags (`--env`, `--root-domain`, `--image-tag`, `--git-tag`, `--deploy-slug`, `--dry-run`, etc.) plus provider flags this script defines (`--account-id`, `--region`, …). From the repo root, CDK-specific values are often passed as `--infra-cdk:account-id=<id>` / `--infra-cdk:region=<region>` on `thonnas infra *` and forwarded as `--account-id` / `--region` to the provider.

```json
{
  "thonnas": {
    "implements_strategies": ["infra.cdk"],
    "infra_provider": {
      "key": "infra-cdk",
      "plan": "infra:plan",
      "apply": "infra:apply",
      "destroy": "infra:destroy",
      "identityAssume": "infra:identity-assume"
    }
  }
}
```

The root CLI discovers these providers automatically and shells out to `npm run <script> -- <flags>` inside each component directory (or to a specific component via `--component infra-cdk`). This keeps provider logic colocated with the component while allowing additional infra engines (Terraform, Pulumi, etc.) to plug into the same flow.

## Configuration (thonnas-config)

This component has a `thonnas-config.json` that declares **internal** env vars used at **deploy time** (when you run `infra:plan` / `infra:apply`). They are read on the machine running CDK and baked into EC2 user-data for compose-host; the instance does not need these env vars at runtime.

- **User-provided during thonnas config setup:** `THONNAS_COMPOSE_GIT_REPO_URL`, `THONNAS_COMPOSE_GIT_USERNAME`, `THONNAS_ROOT_DOMAIN` (and optionally branch, secret name).
- **Flow:** Run `thonnas config resolve` so `components/infra-cdk/.env.<env>` is generated from thonnas-config (with defaults). Edit that file or set the vars in your shell. When you run `infra:apply --env <env>`, the provider loads `.env.<env>` from this component dir, then runs the planner; `buildComposeMetadata` reads `process.env` and injects values into the EC2 user-data script (e.g. `REPO_URL`, `GIT_CLONE_USERNAME`).

See `env.local.example` in this component for the list of compose-related vars.

## Secrets

Secrets are stored in `.thonnas/secrets/.env.<env>` (gitignored) using hierarchical keys (`THONNAS__ENV__COMPONENT__SECRET`). `ensureSecret` lazily generates values and reuses them on subsequent runs. Future phases will introduce AWS Secrets Manager/KMS providers.

## Strategy Registry (Phase 2)

- **Listed strategies and usage:** See [docs/strategies.md](docs/strategies.md) for the full strategy list and how to use them (including **artifact deploy** and the optional `versionMatch` extra for single-version S3 uploads). That doc is the reference for humans and AI when configuring `thonnas-infra.json` per component.
- `src/registry/strategy-mapping.ts` enumerates each supported strategy with the AWS construct and required dependencies (VPC, subnets, SGs, IAM, log groups, etc.). Multi-AZ entries are intentionally omitted for the MVP.
- `resolveStrategies()` produces `ResolvedCloudComponent[]` (construct + hostname/ports metadata) and planned resources:
  - **ECR repositories:** `name = <env>-<component>`, `uriTemplate = {cloudAccount}.dkr.ecr.{region}.amazonaws.com/<name>`, lifecycle placeholder retaining last 5 images.
  - **Security groups:** ALB SG (shared), ECS task SG, EC2 SG, DB SG with the minimal ingress/egress rules described in FEAT-009.
  - **IAM roles:** ECS execution/task roles and EC2 host role with baseline managed policies.
  - **CloudWatch log groups:** `/thonnas/<env>/<component>` with 30-day retention.
- Host routing metadata is computed via `{env}.{component}.{rootDomain}` (prod omits env) and stored on each resolved component to drive ALB listener rules later.

## Dependency Graph (Phase 3)

- `buildDependencyGraph()` consumes deployment intents plus the strategy resolution output to produce an explicit DAG per environment (`generated/<env>/dependency-graph.json`).
- Shared resources (single-AZ VPC, subnets, ALB, ECS cluster, shared ALB security group) are created once per environment; service-scoped dependencies (target groups, listener rules, ECR repos, IAM roles, log groups) remain per-component.
- Nodes capture resource metadata (scope, hostname, runtime type, ports, availability), while edges document relationships (`runs_in`, `fronted_by`, `logs_to`, etc.) needed for CDK stack ordering.

## CDK App Generation (Phase 4)

- `buildCdkApp()` serializes the dependency graph + resolution into `components/infra-cdk/generated/<env>/cdk-app.js`. The entrypoint imports the runtime helper (`createCdkApp`) which instantiates:
  - `NetworkingStack` (single-AZ VPC, optional private subnet + NAT depending on env profile)
  - `EcsSharedStack` (ECS Cluster + shared ALB/listener when any service requires ALB routing)
  - `EcsServiceStack` (Fargate services with per-component log groups, SGs, ALB target groups, listener rules)
  - `Ec2ServiceStack` (beta/beta-feat EC2 docker hosts pulling container images from ECR)
- `createCdkApp` derives stack prefixes from env, project name, and optional **`--deploy-slug`** (sanitized into the stack name when scopes require per-deploy isolation). Requires explicit AWS account/region (via CLI options or `CDK_DEFAULT_*` env vars). Stacks synth to `generated/<env>/cdk.out`.
- New CLI commands:
  - `thonnas infra plan --env <env> [--git-tag <branch|tag>] [--deploy-slug <slug>] --infra-cdk:account-id=<id> --infra-cdk:region=<region>` (or pass `--account-id` / `--region` when invoking `npm run infra:plan` directly) → collector + registry + graph + cdk-app emission (no synth/deploy yet).
  - `thonnas infra apply` / `thonnas infra destroy` follow the same pipeline then execute `aws-cdk deploy|destroy --app "node .../cdk-app.js"` (requires AWS creds).
- Use **`--git-tag`** for the compose-host git checkout only. Use **`--deploy-slug`** for `{deploy-slug}` in hostnames/buckets and for stack isolation (Thonnas CLI pre-validates the slug).
- Image selection comes from `--image-tag` (default `latest`) with future flag for per-component overrides. No Docker builds occur inside infra-cdk—the CLI expects pre-pushed ECR tags.
- **Compose host strategy:** `infra.container.compose-host` (declared by `components/infra-docker`) provisions a single EC2 instance that clones the monorepo, runs `docker compose up`, and optionally maps published services to Route53 A-records when `hostedZoneId`/`hostedZoneName` extras are provided. Use **`--git-tag`** for checkout and **`--deploy-slug`** for per-deploy hostnames/buckets/stack scopes. Setting `monorepoDeploy: true` inside the compose host strategy instructs the planner to ignore every other component for that environment, effectively treating the entire repo as one deployable unit.

## Containerized AWS workflow

To keep host dependencies minimal you can run the entire infra toolchain inside Docker:

```bash
cd components/infra-cdk
npm run infra:docker-build          # builds thonnas/infra-cdk image (Node + AWS CLI + CDK)
npm run infra:aws-config            # launches aws configure inside the container (stored in named volume)
npm run infra:docker-shell          # drops into /workspace with repo mounted
```

- Credentials entered via `infra:aws-config` are written to the docker volume `thonnas-infra-aws-config` (mounted at `/root/.aws`). The host filesystem never gets a `~/.aws` folder, yet subsequent container sessions automatically reuse those credentials.
- `infra:docker-shell` mounts the repo at `/workspace`. Use the installed Thonnas CLI (e.g. `thonnas infra plan ...`) or install via `THONNAS_INSTALL_URL` (curl | sh) if not present. The AWS CLI and CDK CLI inside the image already honor the stored credentials.
- Override defaults with env vars: `THONNAS_INFRA_IMAGE` (custom image tag) and `THONNAS_INFRA_AWS_VOLUME` (alternate volume name). If you already maintain host-side AWS config you can skip the helper scripts and mount `~/.aws:/root/.aws` manually.
- Containers are now named automatically using `<project-name>-infra-cdk` (derived from the root `thonnas-package.json`). Set `THONNAS_INFRA_CONTAINER` if you need a custom name (useful when running multiple shells simultaneously). We also apply Docker Compose–style labels so the shell shows up under the same `{project}/{service}` grouping inside Docker Desktop; override via `THONNAS_INFRA_DOCKER_PROJECT` / `THONNAS_INFRA_DOCKER_SERVICE` if needed.

## AWS Emulator mode (development, test infra-cdk locally)

infra-cdk can bootstrap and deploy against the local [AWS Emulator](https://github.com/aws/aws-emulator) (the `infra-aws-emulator` component) so CDK changes can be tested without a real AWS account. LocalStack (below) stays the S3/Secrets/SNS/SQS dev emulator for applications; it is not a CDK target.

**It is opt-in and limited to env `development`.** Nothing is redirected unless you set `INFRA_CDK_TARGET=aws-emulator`; any other env with that variable set is rejected.

```bash
# 1. Start the emulator (from the infra-aws-emulator component) and load its settings
bash components/infra-aws-emulator/scripts/start.development.sh
set -a; . components/infra-aws-emulator/generated/runtime/endpoint.env; set +a   # real port, CA and credential files
export INFRA_CDK_TARGET=aws-emulator

# 2. Check connectivity and identity, and bootstrap (safe to repeat)
npm run infra:emulator-check -- --bootstrap

# 3. Deploy every stack family to the emulator and see pass/fail per family
npm run infra:emulator-matrix                          # every family except the known-gap ones
npm run infra:emulator-matrix -- --only network,events
npm run infra:emulator-matrix -- --only rds                  # RDS deploys since the emulator-only workaround (US-6)
npm run infra:emulator-matrix -- --include-known-gaps        # also the families that fail on a known emulator gap

# 4. Or run the normal flow against the emulator. On a real project copy, Networking, Wiring and EventsBus deployed
#    and the compose-host stack failed (see known limits below); `thonnas infra apply` itself is untested.
thonnas infra apply --env development      # with INFRA_CDK_TARGET=aws-emulator exported
```

What emulator mode does:

- Reads only `INFRA_AWS_EMULATOR_*` variables (or the file named by `INFRA_AWS_EMULATOR_ENDPOINT_ENV_FILE`); it never reads the emulator component's files by path. Explicit variables win over the file.
- Sets `AWS_ENDPOINT_URL`, `AWS_CA_BUNDLE` **and** `NODE_EXTRA_CA_CERTS` (the SDK used here honors the latter, not `AWS_CA_BUNDLE` alone), the emulator's credential and config files, and the region (`--region`, then `AWS_REGION`, then `INFRA_AWS_EMULATOR_REGION`, then `us-east-1`).
- Removes `AWS_PROFILE`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN` and the other credential variables, so a real credential in your shell is never used.
- Relaunches the CLI once so Node trusts the emulator's certificate (Node reads `NODE_EXTRA_CA_CERTS` only at start).
- Runs a **safety guard before anything is planned or deployed**: the emulator must answer on a loopback address and identify as account `000000000000`, `user/emulator`. Otherwise it stops with a message and sends nothing to real AWS; there is no fallback endpoint.
- Treats a healthy `CDKToolkit` stack as bootstrapped when the SSM version parameter is absent (emulator only; real-AWS behavior is unchanged).

### Local resources on the emulator (`thonnas start`)

With `INFRA_CDK_AWS_EMULATOR=infra-aws-emulator` selected, `thonnas start` runs `scripts/start.development.sh` of this component after the emulator's own start script and before infra-docker starts the dependents. It calls `infra-provider emulator-apply --env development`, which applies the stacks of the strategies in `INFRA_CDK_EMULATOR_APPLY_STRATEGIES` (default `comms.events.pub-sub.sns`: the event topic, the consumer queues, their DLQs and the subscriptions) on the emulator. A second start changes nothing. If the apply fails, the command exits non-zero and names the strategies, so `thonnas start` stops before the dependents. Nothing runs unless the emulator is selected and env is `development`; with LocalStack selected the script does nothing. A full `apply` (all stacks) still fails on the compose-host stack (the emulator ignores `BlockDeviceMappings`), which is why only the named strategies are applied.

Settings that follow the selection: `INFRA_CDK_TARGET` (set for you in development), the apply step above, and infra-docker's generated compose variables. `INFRA_CDK_S3_ENDPOINT` keeps its LocalStack default (see its description). infra-cdk's `aws-secrets-manager` provider serves only non-development envs; development secrets come from the `infra-aws-emulator` or `infra-localstack` secrets provider, whichever is selected.

### Fidelity report (`emulator-validate`)

`npm run infra:emulator-validate` (with the emulator running, `INFRA_CDK_TARGET=aws-emulator` and its `endpoint.env` loaded, as for the matrix) deploys every stack family, including RDS and the known-gap families, twice (the second deploy must report no changes), and writes a per-stack report labelled with the emulator version: `generated/emulator-report/<version>.json` (machine-readable, validated against a schema) and `<version>.md` (for people). Each stack is `pass`, `expected-fail` (it failed on a gap listed in `src/emulator/known-gaps.ts`, with the reason and failing resource) or `fail`. The command exits non-zero **only for regressions**: a failure that is not on the list (or fails on a different resource type than the listed gap, or whose failing resource cannot be read from the output, as after a rollback left by an earlier run), or a listed family that now passes (remove the entry on purpose and commit the new report). The report also lists the resource types actually created per family and any known gap no family exercises (ACM DNS validation).

- The emulator version comes from `INFRA_AWS_EMULATOR_VERSION` in `endpoint.env`, which the emulator's start script reads from the running container; restart the emulator with the current start script if the command says it is missing.
- Options: `--only <families>`, `--known-gaps <file>` (a JSON list instead of the built-in one, used to prove that a regression is caught), `--out <dir>`.
- A copy of the report for each emulator version we have run is committed in `docs/emulator-fidelity/<version>.json` and `.md`. The pin-bump gate (later in FEAT-001) compares a new run with the committed copy.
- Run it on a freshly restarted emulator; a repeat run on the same emulator finds the earlier stacks and the report says so.

**RDS on the emulator (US-6).** The emulator's CloudFormation does not resolve `{{resolve:secretsmanager:...}}` dynamic references, so the password `Credentials.fromGeneratedSecret` produces reaches the instance as literal text and is rejected (reproduction: one `AWS::SecretsManager::Secret` plus one `AWS::RDS::DBInstance` whose `MasterUserPassword` is that reference; the same stack with a literal password is `CREATE_COMPLETE`). `RdsStack` therefore takes an optional `emulatorPlainPassword` prop: with it the instance gets a plain, deterministic, throwaway password and the secret is created with that value (without `host` and `port`). `cdk/runtime.ts` sets it only for `INFRA_CDK_TARGET=aws-emulator` in env `development`; every deployed environment's template is unchanged, which `src/emulator/template-identity.test.ts` proves against the committed hash fixture `src/emulator/__fixtures__/template-baseline.json` (regenerate the fixture from code before the change only when `aws-cdk-lib` changes: `npx tsx scripts/template-hashes.ts --write <file>`).

### Choosing the emulator for a project

A project picks its local AWS emulator with the setting `INFRA_CDK_AWS_EMULATOR`:

- `infra-localstack` (also the default when the setting is absent): LocalStack. Nothing changes.
- `infra-aws-emulator`: the AWS Emulator. infra-docker generates only that emulator, and for env `development` infra-cdk targets it exactly as if `INFRA_CDK_TARGET=aws-emulator` were set (the guard, the credential removal and the relaunch all apply).

Set it as an environment variable, or in `project/config.json` (the `development` section, or `default`):

```json
{ "default": {}, "development": { "INFRA_CDK_AWS_EMULATOR": "infra-aws-emulator" } }
```

Order of precedence: a non-empty environment variable, then `project/config.json`, then `infra-localstack`. An explicit `INFRA_CDK_TARGET` always wins. Other envs (`beta`, `staging`, `production`, `local`) ignore the setting. An unrecognised value fails with a message listing the supported ones. The export has deliberately no default in `thonnas-config.json`: `thonnas config resolve` would write a default into the component's `.env` and override your project setting.

Note: with `infra-aws-emulator` selected, every infra-cdk command for env `development` (plan, apply, destroy, release and the rest) goes to the local emulator. To run infra-cdk against real AWS from `development`, select `infra-localstack` or remove the setting.

Windows: native tools need `C:/...` paths, not `/c/...`; `endpoint.env` already uses the right form. Known limits: state is lost when the emulator stops, IAM is not enforced, and a few stacks fail on emulator gaps (the list below is the one `emulator-validate` uses, on emulator 1.0.338): the Route 53 alias records CDK writes for the CloudFront website and for the ALB (the emulator rejects a null `evaluateTargetHealth`), the compose-host stack (the emulator ignores `AWS::EC2::Instance` `BlockDeviceMappings`), and DNS-validated ACM certificates (they end `FAILED`). RDS deploys through an emulator-only workaround (see below). A repeat run reuses stacks from the earlier run; restart the emulator for a clean one.

## LocalStack and awslocal (development)

For the **development** environment you can use [LocalStack](https://localstack.cloud/) as an S3-compatible endpoint so components (e.g. Verdaccio with `verdaccio-aws-s3-storage`) can store data locally without real AWS.

- **Start LocalStack** (includes S3 and Secrets Manager): `npm run localstack:start`
- **Stop:** `npm run localstack:stop`
- **Logs:** `npm run localstack:logs`

Point the AWS CLI at LocalStack with [awslocal](https://github.com/localstack/awscli-local) (or `AWS_ENDPOINT_URL`):

```bash
# Install awslocal (optional): pip install awslocal
export AWS_ENDPOINT_URL=http://localhost:4566

# Create an S3 bucket (e.g. for dependency-manager-verdaccio-development)
awslocal s3 mb s3://dependency-manager-verdaccio-development
# Or with plain AWS CLI:
aws --endpoint-url=http://localhost:4566 s3 mb s3://dependency-manager-verdaccio-development
```

Components that declare `infra.storage` with a `bucket` name in `thonnas-infra.json` will have that bucket created by infra-cdk when you deploy to beta/prod; in development, create the bucket in LocalStack as above and set `AWS_ENDPOINT_URL` (and optionally `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY` to any value) so the app uses LocalStack.

## AWS MCP server (Cursor troubleshooting)

For AI-assisted troubleshooting of compose-host EC2 deployments (SSM Run Command, CloudWatch Logs, no SSH required):

- **Config:** `components/infra-cdk/.rulesync/mcp.json` — merged into root `.rulesync/mcp.json` by `generate-rules.sh`
- **Requirements:** Docker, bash, AWS credentials in `~/.aws` (or `%USERPROFILE%\.aws` on Windows)
- **Usage:** Run `generate-rules.sh`, restart Cursor. Then ask: "Find the beta compose host EC2 instance" or "Run `tail -100 /var/log/cloud-init-output.log` on the beta compose host"

## Troubleshooting deploy failures

When `aws-cdk deploy` fails with **Early Validation** (e.g. "The following hook(s)/validation failed: [AWS::EarlyValidation::ResourceExistenceCheck]"), get details with the DescribeEvents API:

```bash
aws cloudformation describe-events \
  --stack-name <StackName> \
  --change-set-name cdk-deploy-change-set \
  --region <Region> \
  --filters FailedEvents=true
```

- **NAME_CONFLICT_VALIDATION** – "Resource of type 'AWS::S3::Bucket' with identifier '...' already exists."  
  S3 bucket names are unique per account. If you moved a static-site stack to another region (e.g. us-east-1 for CloudFront/ACM), the old stack in the previous region still owns the bucket. Empty the bucket, delete the old stack in that region, then run `thonnas infra apply` again so the new stack can create the bucket in the target region.

- **UPDATE_ROLLBACK / "Cannot delete export ... as it is in use by ..."** – The Networking stack exports VPC and public subnet IDs. If the **new** template has fewer subnets (e.g. one AZ instead of two), CloudFormation tries to remove an export that another stack (e.g. `EcsShared`) still imports, and the update is rolled back. **Fix:** The runtime always passes `maxAzs: 2` when creating Networking so we never shrink and drop an export. To inspect in AWS:
  ```bash
  aws cloudformation list-exports --region <region> --query "Exports[?contains(ExportingStackId, 'Networking')]"
  aws cloudformation list-imports --export-name "<ExportName>" --region <region>
  ```

## Roadmap

- Multi-AZ/multi-region topologies, ACM automation, Route53 wiring, AWS Secrets Manager provider, IAM hardening.


