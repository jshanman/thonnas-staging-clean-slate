# `thonnas test impacted`

Runs only the tests for journeys actually impacted by the current diff, by composing
[`thonnas journeys impact`](../src/commands/journeys/impact.ts) with `thonnas test <suite>
--journey <id>` for each touched journey.

## This is a fast iteration signal, not a merge-gate replacement

`thonnas test impacted` exists to give fast feedback during local development or on a PR push —
it tells you which journeys *might* be affected by what you just changed, based on static AST
containment and `owned_paths` matching (see `thonnas journeys impact`'s own docs for how impact
is computed).

**It is not a substitute for running the full test suite as the merge gate.** A shared,
unannotated dependency outside any declared `owned_paths` is a known, accepted gap — `thonnas
test impacted` can miss impact in that case. The authoritative safety net for a change before
merge remains running the complete test suite (`thonnas test`, all suites, no `--journey`
filter).

## Usage

```bash
thonnas test impacted                      # diff against auto-detected merge-base
thonnas test impacted --base origin/main    # diff against an explicit ref
thonnas test impacted --suite unit          # pass --suite through to each composed `thonnas test` run
thonnas test impacted --json                # machine-readable output for CI
```

## Environment variables passed to test scripts

`thonnas test`/`thonnas test impacted` set `THONNAS_TEST_SUITE` to the resolved `--suite` value
(when one is given) in the environment passed to each `scripts/test.sh`/`scripts/test.<suite>.sh`
invocation, alongside the existing `THONNAS_ENV`/`THONNAS_PROJECT_ROOT`/`THONNAS_CLI_VERSION`
variables every lifecycle script already receives. A script can read it if it needs to know
which suite it was invoked under without parsing its own filename.

## `--include-hooks`

Controls which declared `journeys-impact` hooks (see
[`docs/journeys-impact-hooks.md`](./journeys-impact-hooks.md) for how to author one) run
alongside the built-in AST/`owned_paths` baseline. `thonnas test impacted` defaults to
`component-scoped` — only cheap, local hooks scoped to the touched component run, limiting
exposure on this fast-iteration path. Pass `--include-hooks all` to also run `project-wide`
hooks, or `none` to run no hooks at all (baseline-only).

