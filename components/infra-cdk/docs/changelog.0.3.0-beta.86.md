## 0.3.0-beta.86

Changes in this version:

- feat: optional `validate.identity.assume` CI step that assumes a separate read-only role (`INFRA_CDK_VALIDATE_ROLE_ARN`, selected with `INFRA_CDK_ASSUME_PURPOSE=validate`); it never falls back to the deploy role
- feat: the GithubOidc stack creates that role when the project name is known, trusted only for `pull_request` and limited to `secretsmanager:DescribeSecret` on `<project>/<env>/*` (no `GetSecretValue`, no `ListSecrets`), and `thonnas infra apply` writes `INFRA_CDK_VALIDATE_ROLE_ARN` to `project/config.json`
- feat: the AWS Secrets Manager provider implements the optional `exists` method with `DescribeSecret`, so `thonnas config verify` can check presence without permission to read values (needs a CLI that supports `exists`)

