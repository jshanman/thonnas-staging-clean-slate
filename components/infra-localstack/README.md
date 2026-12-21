# infra-localstack

One LocalStack AWS API emulator for local and development. This component owns the **container**. Installed packages **contribute** `SERVICES` via `thonnas-infra.json` extras `infra.aws.localstack.services`. **infra-docker e2e-build** unions them into `INFRA_LOCALSTACK_SERVICES`.

**Component Key:** infra-localstack  
**Component Type:** infra  
**env_scope:** development, local

## Install

Installed via the Thonnas marketplace as an `infra` component:

```
thonnas install @thonnas/infra-localstack
```

## Usage

Runs as a Docker Compose service (`infra-localstack`) alongside the rest of the
stack; no manual startup is required beyond `thonnas start`. Other components
contribute the AWS services they need via `thonnas-infra.json` extras
`infra.aws.localstack.services` (see Contributing SERVICES below), and read
`INFRA_LOCALSTACK_ENDPOINT` to talk to the emulator.

## Testing

No component-specific automated tests; verify the container is reachable with:

```
curl http://localhost:4566/_localstack/health
```

## What it is not

Not IaC for deployed AWS. Plan/apply stays on CDK or Terraform. Do not add a second LocalStack in queue-sns or infra-cdk.

## Exports

- `INFRA_LOCALSTACK_ENDPOINT` — default `http://infra-localstack:4566`
- `INFRA_LOCALSTACK_PORT` — default `4566`
- `INFRA_LOCALSTACK_REGION` — default `us-east-1`
- `INFRA_LOCALSTACK_SERVICES` — generated union (comma-separated)

## Selecting the emulator

This component also implements the vendor-neutral strategy `infra.aws.emulator`, together with `infra-aws-emulator` (the AWS Emulator). A project uses exactly one of them, chosen by `INFRA_CDK_AWS_EMULATOR` (environment variable, or `project/config.json`). **The default is `infra-localstack`, so nothing changes unless a project opts in.** When the other emulator is selected, infra-docker does not generate this component's compose service and it stays inert; switching back needs no edit here. Both extras families are accepted and unioned: `infra.aws.emulator.services` and `infra.aws.localstack.services` (likewise for buckets). See the `infra.aws.emulator` strategy in arch-thonnas.

## Secrets backend

This component contributes the writable development secrets backend `localstack-secrets-manager` (priority 250). When the project selects `infra-aws-emulator` (`INFRA_CDK_AWS_EMULATOR`, environment variable or `project/config.json`) the provider is inactive for every env, because `infra-aws-emulator` contributes its own (priority 260). Otherwise it behaves as before.

## Migration alias

Network alias `infra-cdk-localstack` keeps `INFRA_CDK_S3_ENDPOINT=http://infra-cdk-localstack:4566` working.

## Contributing SERVICES

On a package `thonnas-infra.json`:

```json
"extras": {
  "infra.aws.localstack.services": ["sns", "sqs"]
}
```

Baseline: this package contributes `secretsmanager` (it is the development secret provider). infra-cdk contributes `s3,secretsmanager`. queue-sns contributes `sns,sqs`.

## Development secrets

`thonnas.secrets_provider` writes and reads development/local secrets through LocalStack Secrets Manager (`localstack-secrets-manager`). Secret ids match infra-cdk’s AWS Secrets Manager shapes. Deployed envs stay on infra-cdk `aws-secrets-manager`.

