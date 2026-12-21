---
summary: Configure the git repository, branch and read-only token the compose-host EC2 uses to clone your project.
---

# Compose-host git access

The compose-host EC2 instance clones your project repository at boot. These values are baked into its user-data at deploy time.

## Values

| Variable | Meaning |
|----------|---------|
| `THONNAS_COMPOSE_GIT_REPO_URL` | HTTPS clone URL, for example `https://github.com/acme/shop.git`. |
| `THONNAS_COMPOSE_GIT_USERNAME` | Username for private repositories (for a GitHub PAT, your GitHub username). |
| `THONNAS_COMPOSE_GIT_BRANCH` | Branch to check out. Defaults to `main`. |
| `THONNAS_COMPOSE_GIT_PASSWORD_SECRET_NAME` | Name of the secret holding the clone password. Defaults to `GIT_CLONE_PASSWORD`; change it only if your secret store uses another name. |
| `GIT_CLONE_PASSWORD` (secret) | The token or password itself. |

`thonnas config setup` prompts for these. `GIT_CLONE_PASSWORD` is stored by your project's active secret manager and is never written to the repository.

## Create a fine-grained, read-only personal access token (GitHub)

1. GitHub, Settings, Developer settings, Personal access tokens, Fine-grained tokens, Generate new token.
2. Set a short expiration and choose Resource owner (your user or org).
3. Under Repository access pick "Only select repositories" and choose the project repo.
4. Under Repository permissions set **Contents** to **Read-only**. Leave everything else at no access (Metadata read-only is added automatically).
5. Generate the token and copy it immediately.
6. Provide it when `thonnas config setup` asks for `GIT_CLONE_PASSWORD`, or later with `thonnas config set-secret GIT_CLONE_PASSWORD` (hidden prompt; add `--env <env>` for another environment).

Organisations may need to approve fine-grained tokens first.

## Verify

`scripts/config/verify-git-clone-access.js` runs `git ls-remote` against the URL using the username and token. You can run `git ls-remote <url>` yourself to see the same result.

## Security notes

- Grant read-only Contents on one repository, nothing more.
- Rotate the token before it expires and revoke it if exposed.
- Never put the token in a URL, commit, or shared note.

