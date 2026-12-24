# dbt-postgres: db-migrate

## Live Proof (e2e)

**FEAT-015 Phase 1 (T-1.4).** `e2e/` holds a rerunnable, disposable live-proof suite for
`dbmigrate-thonnas`'s migration dispatch, scoped to this component — meant to be re-run on
demand, not a one-shot script.

### What it proves

`e2e/run-live-proof.sh --mode sequence` proves that 3 independently-deployed migrations apply
exactly once across 3 separate dispatches (not one batch): migration 1 only, then migration 1
(skipped, already applied) + migration 2 (new), then migrations 1-2 (skipped) + migration 3
(new). See `feature.md` US-1 (AC-1.1-1.4) in `FEAT-015-dbmigrate-hardening-live-proof`.

### Flags

- `--mode {sequence|rollback|failure-injection}` — **required.** Only `sequence` is implemented
  so far (Phase 1); `rollback` and `failure-injection` are recognized but exit with "not yet
  implemented" (built for Phase 2/3 ahead of time, per this phase's own clarifying-question
  decision).
- `--live` — dispatch through the real release-runner against a real managed database, instead
  of a direct local `db-migrate up`/`status` call. **Requires** `$PROJECT_ROOT` to point at an
  installed thonnas project with `dbt-postgres` as a dependency (this component's own bare repo
  root cannot resolve a `dbmigrate-thonnas` handler — same class of limitation documented in
  `scripts/test-state-backend.sh`).

### The dedicated `thonnas_e2e` database

Every e2e run targets a database named `thonnas_e2e`, never whatever database a real product
uses — kept isolated so this suite never collides with another FEAT-013/FEAT-015 proof's own
state in the same Postgres instance. Run `e2e/reset.sh` before every run (drops and recreates
`thonnas_e2e`, idempotent) to start from a clean slate:

```bash
bash e2e/reset.sh
bash e2e/run-live-proof.sh --mode sequence                     # local
PROJECT_ROOT=/path/to/an/installed/project \
  bash e2e/run-live-proof.sh --mode sequence --live             # real release-runner
```

**Known limitation (`--live` + `thonnas_e2e` isolation):** the real release-runner's
`releaseCommand` (`thonnas db-migrate up --db dbt-postgres --env $THONNAS_ENV`, declared in
`thonnas-infra.json`) is a fixed string — it does not accept a `PGDATABASE` override from this
script. True `thonnas_e2e` isolation while going through the real release-runner additionally
requires the deployed release-runner task's own environment to already have
`PGDATABASE=thonnas_e2e` configured. Confirm which database the release-runner's task is
actually configured for before treating AC-1.5's "no `.state` file" check as sufficient
isolation evidence on its own.

