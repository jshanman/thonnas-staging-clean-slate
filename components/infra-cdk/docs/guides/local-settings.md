---
summary: Choose the root domain for hostnames and the local AWS emulator infra-cdk targets in development.
---

# Local and project settings

Two non-secret values that shape how infra-cdk names and targets things.

## THONNAS_ROOT_DOMAIN

The root domain used to build hostnames for the compose host and other infra, for example `example.com`.

- Resolution order: the `THONNAS_ROOT_DOMAIN` environment variable, then `thonnas.root_domain` in the project's root `thonnas-package.json`.
- Non-development environments require one of the two; planning fails with an explicit error otherwise.
- Development has no real DNS and falls back to the placeholder `example.local`.
- Use a domain you control with a Route 53 hosted zone in the target AWS account.

## INFRA_CDK_AWS_EMULATOR

Which local AWS emulator the project uses in development: `infra-localstack` (the default when unset) or `infra-aws-emulator`.

- Set it in `project/config.json` (the env section, or `default`) or as an environment variable. A non-empty environment variable wins.
- There is deliberately no manifest default, so a resolved default never shadows a project setting.
- With `infra-aws-emulator` selected in development, infra-cdk targets the local AWS Emulator.

Leave it empty if you want LocalStack.

## Verify

Neither value can be probed in isolation. A wrong root domain or emulator name is reported when you run `thonnas infra plan` or start the development environment.

