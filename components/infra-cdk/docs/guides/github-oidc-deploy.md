---
summary: Set the GitHub org and repo that infra-cdk's OIDC trust stack lets assume the deploy role from CI.
---

# GitHub OIDC deploy access

CI runs deploy without static AWS keys. infra-cdk creates an IAM OIDC provider for GitHub and a deploy role that your GitHub Actions jobs assume through `thonnas infra identity assume`.

## Values

| Variable | Meaning |
|----------|---------|
| `INFRA_CDK_GITHUB_ORG` | GitHub organisation or user that owns the repository (for `github.com/acme/shop` this is `acme`). |
| `INFRA_CDK_GITHUB_REPO` | Repository name only, without the owner (`shop`). |

Neither is secret. They are prompted by `thonnas config setup` and stored in the consuming project's `project/config.json`.

## What they control

When the `infra.identity.oidc` strategy is planned, infra-cdk synthesizes a `GithubOidc` stack. The deploy role trusts GitHub tokens whose `sub` claim matches, by default, `repo:<ORG>/<REPO>:environment:<ENV>` and `repo:<ORG>/<REPO>:ref:refs/heads/<ENV>`. Override the patterns with `INFRA_CDK_OIDC_SUBJECT` (optional, comma-separated). If org or repo is empty the stack is skipped with a warning, so the role will not exist.

## Which environments it serves

It serves CI-driven environments such as beta and above, on GitHub-hosted runners. In development, local credentials are used and `identity.assume` is a no-op.

## Steps

1. Set both values with `thonnas config setup --env beta`.
2. From a laptop with admin-capable credentials (see `aws-credentials.md`), run `thonnas infra bootstrap --env beta`, or `thonnas infra apply --env beta --strategies infra.identity.oidc`.
3. Copy the `DeployRoleArn` stack output into `INFRA_CDK_DEPLOY_ROLE_ARN` and commit it (it is not secret).
4. Use a workflow with `permissions: id-token: write` and a step running `thonnas infra identity assume --env <env>`.

## Pre-merge checks (read-only role)

A `validate` stage, such as the pre-merge `thonnas config verify`, can run on pull requests without deploy permissions. infra-cdk contributes an optional `validate.identity.assume` step that assumes `INFRA_CDK_VALIDATE_ROLE_ARN` over GitHub OIDC (`INFRA_CDK_ASSUME_PURPOSE=validate`).

- **Separate role, never a fallback.** The validate role is trusted for the `pull_request` subject, which any PR author can trigger, so it can only check that secrets exist: Secrets Manager `DescribeSecret` on `<project>/<env>/*`. It has no `GetSecretValue`, no `ListSecrets` and no write access. It never falls back to the deploy role; if its ARN is unset the step skips with a warning and the secrets check then reports the backend as unreadable.
- **Created by the same stack.** `thonnas infra apply` creates it next to the deploy role whenever the project name is known (`THONNAS_PROJECT_NAME`) and writes the `ValidateRoleArn` output to `project/config.json` as `INFRA_CDK_VALIDATE_ROLE_ARN`. Commit it, like `INFRA_CDK_DEPLOY_ROLE_ARN`.
- **Presence only.** `thonnas config verify` checks presence through the provider's `exists` method (`DescribeSecret` here), which needs a CLI that supports it; older CLIs read the value and need `GetSecretValue`. Anything that needs a value, such as `config doctor` verify scripts, belongs in a protected environment, not on pull requests.
- **Fork PRs get no token.** GitHub does not issue OIDC tokens to workflows from forks, so the check cannot run there.

## Verifying

A wrong org or repo is not checked locally. It surfaces when the workflow cannot assume the role, so double-check spelling and case against the GitHub URL.

## Security notes

Never add AWS keys to GitHub Secrets for deploys, and never use `gh secret set` for cloud keys. Keep the trusted `sub` patterns as narrow as your workflow allows.

