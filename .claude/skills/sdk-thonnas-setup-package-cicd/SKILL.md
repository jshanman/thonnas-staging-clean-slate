---
name: sdk-thonnas-setup-package-cicd
description: >-
  Set up, repair or verify the standard CI/CD of a Thonnas marketplace package
  repo (component, module or lib), so pull requests run its tests and a merge to
  beta, staging or main bumps the version and publishes the package. Use for a
  new package repo, a repo with no or stale .github/workflows, a repo still
  calling ci-bump-tag-beta.sh, or when asked to "set up CI/CD", "make this repo
  publish on merge", "check this repo's publishing setup" or "apply the package
  CI standard".
---
# Set up or verify package repo CI/CD

For anyone who publishes a package to the Thonnas marketplace. One git repo publishes one package.
The pipeline is described in two portable JSON files (`thonnas-cicd.project.json` and
`thonnas-cicd.json`). A cicd lib turns them into the pipeline files of one CI platform. Never
hand-write the platform's pipeline files.

| Event | What runs |
|---|---|
| Pull request to `beta`, `staging` or `main` | `validate` and `test` (the package's tests) |
| Merge to `beta` | version `X.Y.Z-beta.N`, build, pack, publish, then commit and tag the version |
| Merge to `staging` | the same with `X.Y.Z-rc.N` |
| Merge to `main` | the same with `X.Y.Z` |

Only the beta marketplace exists today. `staging` and `main` build and then stop at publish with
"No marketplace is set"; nothing is published or tagged. Do not try to make them pass.

## Choose the cicd lib

A cicd lib is any marketplace lib that implements the `cicd.workflow` strategy. The two JSON files
are the same whichever one is used; the lib decides which CI platform runs them.

1. If the repo already uses one (a dependency in the root `thonnas-package.json`, or a folder
   under `.thonnas/libs` whose manifest lists `cicd.workflow`), keep it.
2. Otherwise ask the user where their CI runs, and look on the marketplace for a lib that
   implements `cicd.workflow` for that platform. Today the only one is `@thonnas/cicd-github-actions` (GitHub
   Actions); use it unless the user names another.
3. Install it: `thonnas lib install <cicd lib>`.

For this standard the lib must ship `scripts/ci-version.sh` and `scripts/ci-publish.sh`
(`@thonnas/cicd-github-actions` does from 0.3.0-beta.31; its
`docs/marketplace-release-channels.md` describes the channels in full). The script stops with a
clear message when the chosen lib does not.

## The script

`scripts/setup-package-cicd.js` of this lib does the file work for all three package types and
any cicd lib. After `thonnas lib install @thonnas/sdk-thonnas` it is at
`.thonnas/libs/sdk-thonnas/scripts/setup-package-cicd.js`. Run it from the repo root:

```bash
S=.thonnas/libs/sdk-thonnas/scripts/setup-package-cicd.js
node $S --check      # verify: writes nothing, exits 1 when something fails
node $S --dry-run    # list the files it would change
node $S              # apply
```

It detects the package, its type and the cicd lib, and prints all three first. It writes
`thonnas-cicd.project.json`, the publisher `thonnas-cicd.json`, and copies the cicd lib's
`scripts/ci-version.sh` and `scripts/ci-publish.sh` into the package folder. It adds the cicd lib
to the root dependencies and regenerates the pipeline files (with the lib's generator, or it tells
you to run `thonnas setup`). It keeps the repo's existing test, compile and pack commands, extra
steps and extra pipelines. It never commits, pushes or changes anything on the remote.

If detection is wrong, pass `--package-dir <dir>`, `--type <component|module|lib>` or
`--cicd-lib <package name or folder>` (needed when more than one cicd lib is installed).

## Verify an existing repo

Run `node $S --check` and report each line. It checks:

- the two JSON files and the two scripts match the standard;
- the generated pipeline files match what the cicd lib would write;
- the scripts are executable in git;
- pull requests run a real test command;
- which beta version the next merge publishes, and (modules and libs) whether its changelog exists;
- the remote has a `beta` branch;
- the publish secrets exist (GitHub remotes only; names only, needs `gh`; it never reads a value);
- the marketplace address is `https://` (the `THONNAS_REGISTRY_URL` variable and the publisher file).

`FAIL` lines must be fixed. `warn` lines need a decision from the user. If files differ, show the
user `--dry-run` output and apply only when they agree.

## Set up or repair a repo

Work in a branch cut from the remote `beta` branch. Choose and install the cicd lib first (above).

1. **Apply.** `node $S --dry-run`, then `node $S`. Read the diff.

2. **Test command.** Look at `test.unit` in the publisher `thonnas-cicd.json`. If it is `true` and
   the package has tests, run the script again with `--test "<command>"`. Run that command locally
   once to see it pass.

3. **Version.** The script prints "next beta version". If it jumps to a new minor unexpectedly,
   the repo has a stable tag for the current base version (`git tag --list`); tell the user before
   going on.

4. **Changelog (modules and libs).** Their build needs `docs/changelog.<version>.md` for the
   version being published, and the pull request fails without it. Write
   `docs/changelog.<next beta version>.md` in the package folder. Every later pull request needs
   its own.

5. **CI platform side** (ask the user before each; these change the remote):
   - The `beta` branch exists on the remote. `staging` and `main` can wait until those channels
     are used.
   - The secrets `THONNAS_THONNASRC` and `THONNAS_REGISTRY_AUTH_TOKEN` exist on the CI platform.
     If not: the user runs `thonnas login --web`, then `thonnas config setup`; the cicd lib's
     setup hook uploads the missing ones from their `.thonnas/.thonnasrc`. If the chosen lib has
     no such hook, follow its docs. Never read, print or paste the token, and never pass it on a
     command line.
   - Each channel (`beta`, `staging`, `production`) can need a different token under the same
     name. On GitHub that is an environment secret: the publish job uses the value of the GitHub
     environment named like the channel when one is set, else the repo-level value.

6. **Prove it.** Run `node $S --check`. Commit, push, open a pull request to `beta`. Its jobs
   (on GitHub Actions: `check` and `test`) must pass. After the merge, the `beta` run must end with a `Published` line in
   the `release` step, a `chore: bump version to <version> [skip cicd]` commit and a tag on
   `beta`. Report the published version. Merge only when the user asked for it.

## When publish fails

- **Sign-in error although the secrets are set** ("not signed in", 401 or 403 in the `release`
  step). Look at the "Publishing ... to <address>" line just above it. If the address starts with
  `http://`, that is the cause: the marketplace redirects `http` to `https`, and the CLI does not
  send the sign-in header again after that redirect, so the token never arrives. The address comes
  from `THONNAS_REGISTRY_URL`, which on GitHub is a repository or environment **variable**, not a
  secret. Set it to the `https://` address (ask the user first), or remove it on `beta` to use the
  default. Do not replace the token; it is not the problem. The same happens locally with
  `thonnas publish --registry http://...`.
- **"No marketplace is set"** on `staging` or `main`: expected until those marketplaces exist.
- **"Missing required package doc(s): docs/changelog.<version>.md"** in the build: add that file
  in a pull request (modules and libs).
- **`thonnas: command not found`**: the cicd lib is older than the one this standard needs;
  install the current version and run the script again.

## Differences between package types

| | Component | Module | Lib |
|---|---|---|---|
| Package folder | `components/<key>/` | repo root | `lib/` (older libs: repo root) |
| Publisher `thonnas-cicd.json` | repo root, steps set `workingDirectory: components/<key>` | repo root | next to the package |
| `contributions` in the project file | `"root"` | `"root"` | `"root"` only when the file is at the repo root |
| Default test | `npm ci && npm test` | `true` (tests live in host components) | `npm ci && npm test` |
| Compile | `thonnas component build . --yes --no-module-removal --skip-validation` | `thonnas module build <tm> --yes --ai-provider inline` | `thonnas lib build .` |
| Pack | `thonnas component pack . --yes --skip-validation` | `thonnas module pack <tm> --yes` | `thonnas lib pack .` |
| Pull request changelog check | none (the build does not need one) | `validate.changelog` | `validate.changelog` |
| Version step | `bash scripts/ci-version.sh` | `bash scripts/ci-version.sh --local-commit` (module build needs a clean tree) | `bash scripts/ci-version.sh` |

Why a component's publisher file is at the repo root: `components/<key>/thonnas-cicd.json` ships
inside the component and tells projects that install it how to test and build it. Version and
publish steps must not be in it. Keep only consumer steps (such as `test.unit`) there.

## Rules

- Do not edit generated pipeline files (on GitHub: `.github/workflows/thonnas*.yml`). Change the
  two JSON files and run the script (or `thonnas setup`) again.
- Keep `thonnas-cicd.json` portable: no CI platform syntax in it (for GitHub: no `${{ }}`, `uses`,
  `runs-on` or `needs`).
- `scripts/ci-version.sh` and `scripts/ci-publish.sh` are copies of the cicd lib's files. Do not
  edit them in a package repo; update the lib and run the script again.
- A repo with extra pipelines or deploy steps keeps them; the script only sets the standard steps
  and pipelines.
- A pull request that fails because the pipeline files are stale was generated with a different
  cicd lib version than CI installs. Install the published version and run the script again.
- Each merge to `beta` publishes a new version. Do not merge only to test the pipeline without
  telling the user.
