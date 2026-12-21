# infra-cdk Component Overview

**Purpose:** Translate tech-agnostic `thonnas-infra.json` specs into AWS CDK stacks using a four-layer flow (collector → strategy mapping → dependency graph → CDK app emission) plus provider CLIs for plan/apply/destroy.

---

## Key Responsibilities
- **Collector (`src/planner/collector`)** – validates every component’s infra declaration, merges environment overrides, and deduplicates secrets.
- **Strategy Resolver (`src/registry`)** – maps abstract strategies to AWS constructs (ECS, EC2, RDS, DocumentDB, Elasticache, compose host).
- **Graph & Stacks (`src/graph`, `src/stacks`)** – dedupe shared resources (single-AZ VPC, ALB, ECS cluster) then emit stack constructs consumed by CDK runtime.
- **CDK Runtime (`src/cdk`)** – `buildCdkApp()` serializes the graph/resolution into `generated/<env>/cdk-app.js`, and `runtime.ts` wires the stacks.

## Provider Workflow
1. **Build once:** `npm run build` (generates `dist` for CLI + CDK runtime).
2. **Plan/apply/destroy:** `npm run infra:plan|apply|destroy -- --env beta --account-id <id> --region <region> [--root-domain ... --image-tag ... --git-tag ... --deploy-slug ...]`. From the repo root, `thonnas infra *` forwards shared flags plus npm-style `--infra-cdk:account-id=<id>` and `--infra-cdk:region=<region>` (see `thonnas.infra_provider.key`).
3. **Artifacts:** `components/infra-cdk/generated/<env>/deployment-intents.json`, `dependency-graph.json`, `cdk-app.js`, and `cdk.out/`.
4. **Dockerized toolchain:** `npm run infra:docker-build`, `npm run infra:aws-config`, `npm run infra:docker-shell` keep AWS credentials inside the named volume and mount the repo at `/workspace`.
5. **Secrets Manager provider:** `src/config/awsSecretsManager.provider.js` is loaded by `thonnas config setup` / `resolve` (path `components/infra-cdk/src/config/awsSecretsManager.provider`). It uses the host AWS credential chain (env or `aws configure`); it does not declare access keys in `thonnas-secrets.json`.

## Local AWS Emulator mode (CDK testing, development only)
- Opt-in only: `INFRA_CDK_TARGET=aws-emulator`, or the explicit project selection `INFRA_CDK_AWS_EMULATOR=infra-aws-emulator` (environment variable or `project/config.json`), and only with `--env development`. Never make it implicit or default (no manifest default for the selection); never accept it for another env, where the setting is ignored. An explicit `INFRA_CDK_TARGET` wins.
- Configuration comes from `INFRA_AWS_EMULATOR_*` environment variables only (or the file named by `INFRA_AWS_EMULATOR_ENDPOINT_ENV_FILE`). Do not read the infra-aws-emulator component's files by path.
- The identity guard must run before any plan, bootstrap or deploy and must fail closed; do not add a fallback endpoint or a "warn and continue" mode.
- Real AWS credentials and profiles are removed from the environment in emulator mode; set `NODE_EXTRA_CA_CERTS` as well as `AWS_CA_BUNDLE`, and pass `C:/` paths to native Windows tools.
- Any change to a stack class made for the emulator must be gated on emulator mode so templates for deployed environments stay identical.
- `scripts/start.development.sh` applies the strategies in `INFRA_CDK_EMULATOR_APPLY_STRATEGIES` (default `comms.events.pub-sub.sns`) on the emulator when it is selected, and does nothing otherwise; never make it apply against anything but the emulator.
- Commands: `npm run infra:emulator-check [-- --bootstrap]`, `npm run infra:emulator-matrix [-- --only <names>] [-- --include-known-gaps]`, and `npm run infra:emulator-validate [-- --only <names>] [-- --known-gaps <file>] [-- --out <dir>]` (the fidelity report: pass / expected-fail / fail per stack, JSON and Markdown labelled with `INFRA_AWS_EMULATOR_VERSION`, exit non-zero only for regressions).
- Known emulator gaps live only in `src/emulator/known-gaps.ts`; `known-gaps.test.ts` keeps it consistent with `families.ts`. Add an entry when a family fails on a confirmed gap; remove it when the report says an expected failure now passes.
- RDS uses the emulator-only `emulatorPlainPassword` path in `RdsStack`, set only for `INFRA_CDK_TARGET=aws-emulator` in env `development`; never set it for another env, and keep `template-identity.test.ts` green (deployed templates must equal the committed baseline).

## Local AWS Sandbox (LocalStack)
- `npm run localstack:start` spins up `localstack/localstack` with Secrets Manager enabled (exposed on `http://localhost:4566`).
- `npm run localstack:stop` stops and removes the container; `npm run localstack:logs` tails its output.
- When running config resolve against LocalStack, set `AWS_REGION` and `AWS_SECRETS_MANAGER_ENDPOINT=http://localhost:4566` so the AWS provider persists secrets without touching a real AWS account.

## Common Tasks
- **Add new strategy mapping:** update `src/registry/strategy-mapping.ts`, extend `StrategyRegistry` types, and teach the graph builder how to provision required resources.
- **Update compose host flow:** edit `src/stacks/compose-host-stack.ts` (user-data, Route53 records, Git clone logic) and ensure planner metadata surfaces extras like `publishedServices`.
- **Expose new CLI flags:** wire options through `src/bin/infra-provider.ts`, `src/planner/plan.ts`, and the Thonnas CLI orchestrator.
- **Regenerate artifacts after edits:** `npm run build && npm run test && npm run infra:plan -- --env beta ...` to verify the CDK payload matches expectations.

Keep documentation/token usage lean—reference this overview from `.rulesync/rules/infra-cdk.md` and dive into source files for implementation details.

