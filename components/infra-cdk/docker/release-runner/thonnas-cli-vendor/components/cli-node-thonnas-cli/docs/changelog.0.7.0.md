## 0.7.0

- **Config guides and verification.** `thonnas-config.json` and `thonnas-secrets.json` entries can declare a `guide` (a markdown file that tells a human or AI how to obtain the value) and an optional `verify` script. `config setup` shows the guide before it asks; `thonnas config doctor` runs every verify script (trust prompt, `--yes`, `--strict`, `--json`) and never prints a value. A guide alone covers a user-provided value; `thonnas config validate --require-guide` and publish report values with no guide.
- **Secrets stay out of committable files.** The OS keychain (Windows Credential Manager, macOS Keychain, Linux Secret Service) is the default local secret manager. `thonnas config set-secret <key> --env <env>`, `get-secret` and `config backend` select and use it; a project can pick another backend (for example an AWS emulator).
- **infra-docker injects secrets** from the active secret manager when the stack starts. `thonnas start` is unchanged.
- **Optional config values.** Config exports and internal entries accept `required: false`; doctor reports an unset optional config value as skipped and non-interactive setup skips it.
- **Module-owned entries.** `config setup` resolves a module's guide against the module's own directory, as doctor already did.
- **Libs can own config files** and take part in config discovery.
- Includes everything in `0.6.0-beta.21`.
- **`thonnas config verify --env <env>`.** Checks that every required secret (user-provided and generated; not `required: false`, no default) is set for an environment, for pre-merge CI. Presence only; exit 0 all set, 1 missing, 2 could not run. When secrets are missing it tells you to run `thonnas config setup --env <env>` from a development machine.
- **`thonnas db-migrate` honours `THONNAS_ENV`.** It resolved variables for `development` when run in a container started with another environment.
- **infra-cdk: read-only role for pre-merge checks.** New optional `validate.identity.assume` CI step assumes `INFRA_CDK_VALIDATE_ROLE_ARN` over GitHub OIDC (`INFRA_CDK_ASSUME_PURPOSE=validate`) so a pipeline's validate stage, such as `thonnas config verify`, can check Secrets Manager. It never falls back to the deploy role.
- **infra-cdk: the GithubOidc stack creates the read-only validate role.** `thonnas infra apply` adds a role trusted only for `pull_request`, limited to `DescribeSecret` on `<project>/<env>/` (it cannot read secret values, list secrets or write), and writes `INFRA_CDK_VALIDATE_ROLE_ARN` into `project/config.json`.
- **`config verify` checks presence without reading values.** Secret providers may implement an optional `exists` method; `thonnas config verify` uses it (falling back to `resolve` for providers without one). The AWS Secrets Manager provider implements it with `DescribeSecret`, so the pre-merge role needs no `GetSecretValue`. A denied or failed lookup under the project prefix stops the check with a hint instead of reporting secrets as missing.

