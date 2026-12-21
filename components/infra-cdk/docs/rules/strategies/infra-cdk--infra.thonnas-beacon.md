# Strategy Implementation: infra.thonnas-beacon

**Component:** infra-cdk  
**Scope:** production only, one beacon per (project, production environment)

## What it is
A tiny, almost-free "still running" signal. A Node 22 Lambda (128 MB, 15 s) is invoked once a day by an EventBridge Scheduler schedule (`rate(1 day)`). It checks that the project's CloudFormation stacks exist and sends a ping to the marketplace (`POST {registryUrl}/api/v1/beacon/pings`, header `Authorization: Bearer <secret>`).

## Lifecycle: created at infra apply, triggered by a release
| Command | Script | What it does |
|---|---|---|
| `beaconProvision` | `infra:beacon-provision` | infra apply time. Writes the secret to SSM and deploys the beacon stack (own CDK app, `--exclusively`, idempotent). No deployment data, no manifest, no invoke. |
| `beaconTrigger` | `infra:beacon-trigger` | release time. With the deployment args it writes the single state object `state.json` to the beacon bucket, then invokes the function once. Without them it only invokes. Fails with "the beacon is not provisioned: run thonnas infra apply for production" when the stack does not exist. |
| `beaconDeprovision` | `infra:beacon-deprovision` | empties the bucket (including `state.json`), deletes the stack and the SSM parameter. No-op when absent. |

Arguments:
- provision: `--env production --project-root <dir> [--probe-stacks a,b] [--region] [--dry-run --out <dir>]`. Without `--probe-stacks` the exact stack names come from the planner (same rows `apply` uses); with `--dry-run` a placeholder name is used and neither AWS nor the planner is called.
- trigger: `--env production --project-root <dir> [--project-id <id> --deployment-id <id> --registry-url <url> --manifest-file <path>] [--region] [--local] [--dry-run --out <dir>]`. The four deployment args come all together or none. The registry URL must be https (http only for localhost, 127.0.0.1, [::1]). `--dry-run --out` with the args writes `<out>/beacon.state.json` and nothing else; `--local` runs the handler in-process.
- The secret is read ONLY from the environment variable `THONNAS_BEACON_SECRET` (required by provision; trigger refreshes the SSM parameter with it when set, so deleting the CLI's `secrets.json` and releasing rotates it). A non-production env exits non-zero and changes nothing.
- `thonnas.beacon.handler` points at `dist/beacon/handler.js`, which exports `createHandler({probe, post, now, env, timeoutMs, readManifest, getSecret})` for the offline conformance suite. The npm scripts do not build: they require a prebuilt `dist` (run `npm run build` without the secret first).

## Design rules
- Not part of `runtime.ts` or the planner rows: its own minimal CDK app (`src/beacon/app.ts`, out dir `generated/<env>/beacon/cdk.out`).
- The template and the Lambda environment hold only static, non-secret config: `BEACON_STATE_BUCKET`, `BEACON_STATE_KEY` (`state.json`), `BEACON_PROBE_STACKS`, `BEACON_SECRET_PARAM`. No deployment id, project id or registry URL.
- State: every run reads `state.json` (`{projectId, env, deploymentId, registryUrl, deployedAt, packages}`) from S3; absent or invalid state means silent. The deployment id and the manifest come from the same object, so they cannot disagree. The object holds no secret.
- Secret: SSM SecureString `/thonnas/<project>/<env>/beacon/secret`; never in the template, a Lambda env var, an output, the state object or a log.
- IAM is exactly: `cloudformation:DescribeStacks` on the exact stack ARNs, `ssm:GetParameter` on the secret, `s3:GetObject` on the state object only, log write. No VPC, NAT or EC2.
- Probe: `DescribeStacks` per exact name. Healthy = at least one healthy `*_COMPLETE`; `healthy:false` only when every stack is gone; in-progress, failed-rollback and other indeterminate states, AccessDenied and throttling = silent.
- Ping body is exactly `{projectId, env, deploymentId, healthy}`; `manifest` is added only after an `unknown_deployment` answer (one re-send).
- Every resource uses `DESTROY`; the bucket has block public access and SSE-S3, no auto-delete custom resource (deprovision empties it, versions included). A full production `infra-cdk destroy` also runs deprovision (failure only warns).
- A dry run runs the same synth code as the real deploy; the offline tier cannot prove the real deploy.

## Known leftovers
The handler code asset stays in the CDK bootstrap bucket after destroy (the stack cannot own it).

