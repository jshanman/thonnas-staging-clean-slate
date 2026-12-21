---
summary: Create AWS access keys for CDK plan/apply and store them with your project's active secret manager.
---

# AWS credentials for infra-cdk

infra-cdk needs `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` on a developer machine to plan and apply CDK stacks. This guide covers getting them.

## 1. Create or pick an AWS account

Sign up at https://aws.amazon.com or use an account your organisation already owns. Prefer a dedicated account (or member account) for each environment you deploy to.

## 2. Create a deploy identity

Pick one:

- **IAM Identity Center user (preferred for people).** Create a user and a permission set in IAM Identity Center, assign it to the account, then sign in with `aws sso login --profile <profile>`. This gives short-lived credentials and no long-term keys.
- **IAM user (when you need static keys).** In the IAM console create a user for deployments and attach a customer-managed policy that grants only what CDK needs: CloudFormation, the CDK bootstrap bucket/roles (`sts:AssumeRole` on the `cdk-*` roles), and the services the stacks create (EC2, S3, IAM roles, Route 53, Secrets Manager, and so on). Avoid `AdministratorAccess` beyond initial bootstrap.

## 3. Create access keys (IAM user only)

1. IAM console, Users, your deploy user, Security credentials, Create access key.
2. Choose "Command Line Interface (CLI)".
3. Copy the access key ID and secret access key now. The secret is shown only once.

## 4. Configure the AWS CLI

```bash
aws configure
```

Enter the key pair and a default region. This writes `~/.aws/credentials`.

## 5. How Thonnas finds the keys

`scripts/config/read-aws-credentials.js` looks, in order, at:

1. the `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` environment variables (or their `SECRET__`-prefixed forms),
2. the profile named by `AWS_PROFILE` (default `default`) in `~/.aws/credentials` (or `AWS_SHARED_CREDENTIALS_FILE`).

If neither yields a value, `thonnas config setup` prompts for it. Entered values are stored by your project's active secret manager. Do not commit keys or paste them into files in the repository.

To change a stored value later (the value is read from a hidden prompt, never from the command line):

```bash
thonnas config set-secret AWS_SECRET_ACCESS_KEY --env beta
```

`thonnas config get-secret AWS_SECRET_ACCESS_KEY --env beta` shows whether it is set and which secret manager holds it, without printing the value.

## 6. Verify

`thonnas` can check the pair with `scripts/config/verify-aws-credentials.js`, which calls `aws sts get-caller-identity` and prints `Authenticated as <arn>`. You can run the same call yourself: `aws sts get-caller-identity`.

## CI

Do not give CI static keys and never run `gh secret set` with cloud keys. CI authenticates with GitHub OIDC: see `github-oidc-deploy.md`.

## Security notes

- Rotate keys regularly and delete unused ones.
- Never share the secret key in chat, tickets or commits.
- Prefer Identity Center sign-in over long-lived keys.

