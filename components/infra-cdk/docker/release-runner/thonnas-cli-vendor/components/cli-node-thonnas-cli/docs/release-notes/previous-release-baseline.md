# Release note: CLI-managed previous-release baseline (FEAT-014)

The CLI is published through npm scripts, not `component build`, so the marketplace `docs/changelog.<version>.md`
convention does not apply here; this note is the changelog entry for the release that ships FEAT-014.

## Summary

`thonnas module build`, `thonnas component build` and `thonnas lib build` now find the previous release themselves and
build the update set against it. You no longer keep a `-prev` checkout or run `git worktree add`, and builds leave no
clutter next to your repository.

## What's new

- **Auto-detected baseline:** the highest git release tag below the version being built (tag forms `X`, `vX`,
  `<package>@X`, `<name>-X`) is snapshotted under `.thonnas/tmp/prev-baseline/` and removed after a successful build.
  A failed build keeps it and prints the path; the next successful build removes leftovers.
- **`--prev-ref <version|ref>`:** use a release version (looked up as a tag) or any git ref.
- **`--no-update-set`:** build the create-all set only (first release).
- **`--prev-version <path>`:** unchanged; the path you give is never modified or deleted.
- **`--json`:** a `baseline` object (`source`, `version`, `tag`, `commit`, `path`, `retained`).
- **Exit code 3:** the previous release could not be resolved. The message states the cause and the fix.
- **Subfolder components and libs:** the baseline is that subfolder at the previous tag.
- **`install-patch-set` message:** the error for a package built without an update set now points at the new default
  and the baseline flags.

## Behavior change (action may be required)

`component build` and `lib build` used to build an update set only when you passed `--prev-version`. They now
auto-detect the previous release, like `module build`.

- A **first release** (no earlier tag) must be built with `--no-update-set`, otherwise the build exits with code 3.
- A **clone without tags** needs `git fetch --tags` first.
- CI jobs that run `thonnas lib build .` or `thonnas component build .`: the normal beta flow keeps working (full
  history is checked out and the version step tags the previous version first); a package's very first CI run needs
  `--no-update-set`.
- `lib build` outside a git repository: use `--no-update-set` or `--prev-version <path>`.

See the migration page in the documentation site, "Previous-release baseline", for the case-by-case table.

## Fixes

- Snapshots of a subfolder component or lib were empty when git ran inside that subfolder; archives are now taken from
  the repository top level.
- `lib build --json` now produces JSON (the subcommand default used to overwrite the program-level option).
- `lib build` reports an invalid lib's own validation error before any baseline error.
- A baseline tag or ref from before the component or lib folder existed now exits with code 3 and a clear message
  (it used to exit 1 with a raw git error).
- `journeys impact` no longer reports documentation files (including planning docs under `project/features/`) as
  undeclared impact.

## Known issues

- The "baseline kept at ..." message after a failed build is written straight to standard error.
- The sweep never removes the snapshot of the build that is currently running, even after 24 hours.
- An intermittent `TAR_BAD_ARCHIVE` from `snapshot.test.ts` was seen once under heavy parallel load and not
  reproduced; a failed snapshot now reports how many bytes git produced and its exit code.

