---
description: >-
  Bootstrap pipeline identity, verify secrets for every deploy environment, then
  open or update a pull request
---
# /publish - Feature Publish (No Review)

Run after the last `/apply-learnings` (and after `/plan-install-deps` / init when new packages ship `infra.bootstrap`). There is **no** draft or review stage.

Load component prompts named `sdlc/publish.md` (same discovery pattern as `coding.verify.md`). Do not search the marketplace.

## Workflow Position

```
… → /verify {n} → /apply-learnings {n}
     ↓
[/publish] ←── YOU ARE HERE (after the last phase)
```

## Execution Steps

1. **Branch check.** Stay on a development branch (`feature/*`, `feat/*`, `bugfix/*`, `hotfix/*`, `fix/*`).
2. **Read prompts.** Open every installed `sdlc/publish.md` (components, modules, libs). Typical contributors: `cicd-github-actions` (GitHub org/repo), `infra-cdk` (AWS SSO/profile).
3. **Choose env.** Bootstrap the pipeline env this branch will hit (usually `beta`). Do **not** default to production.
4. **Bootstrap.** If any package declares `infra.bootstrap` in `thonnas-infra.json`, run:

   ```bash
   thonnas infra bootstrap --env <env>
   ```

   If **no** `infra.bootstrap` contributors exist, skip bootstrap. Still open/update a PR. Do not hard-fail a local-only project.
5. **Verify secrets for every environment a merge will deploy to.** Run this on the developer machine, never on a deploy host or in CI-only. By now the feature's phases are done, so any secret a phase newly required exists in a `thonnas-secrets.json` (or `thonnas-config.json`) and must be created before merge, because merging triggers CI/CD to deploy and a missing secret fails there instead.
   1. List the environments to check: every `env` named by a pipeline in the project's `thonnas-cicd.project.json` that the merge will run (for example `beta`, then `staging` and `production` once promoted), plus any other remote environment this branch will reach. Skip `development`; local secrets are handled by `thonnas setup`. If the project has no remote environment, skip this step.
   2. For each environment run:

      ```bash
      thonnas config verify --env <env>
      ```

      It checks that every required secret is set (presence only, it never prints a value) and lists any that are missing.
   3. If anything is missing, create it from the developer machine against that environment, then re-run verify until it passes:

      ```bash
      thonnas config setup --env <env>
      thonnas config verify --env <env>
      ```

      Setup needs credentials that can write secrets for that environment (for example the AWS profile or SSO session named in the `infra-cdk` `sdlc/publish.md`). If you cannot sign in to an environment, stop and tell the user which environment and which secrets are outstanding. Do not open the PR as if they were set.
   4. Report one line per environment: all set, or the missing names.

   `thonnas config validate` checks config and secret declarations (metadata, guides); it is not a substitute, since it does not look at what is actually stored. `config verify` is the check that the values exist.
6. **PR.** Open or update the pull request for this branch (`gh pr create` / `gh pr view` as appropriate). Do not merge. Put the per-environment secrets result in the PR description.

## Do not

- Overload `thonnas setup --env` for remote identity
- Run a full `thonnas infra apply` as the default pre-PR action
- Run `thonnas config setup` on a deploy host (hosts only resolve secrets; setup runs on the developer machine)
- Print, paste or commit a secret value, or write one into the PR description
- Require live AWS or `gh` for projects that skipped bootstrap
