# Strategy Implementation: storage.migrations

**Component/Module:** dbt-postgres
**Strategy:** `storage.migrations`
**Category:** storage
**Purpose:** Real, DB-resident migration tracking and locking for `dbmigrate-thonnas`

---

## Implementation Approach

### Overview

`dbt-postgres` implements `storage.migrations` by declaring the 5 `state_*` commands in its
`thonnas-db.json` registry entry that `dbmigrate-thonnas` dispatches to
(`CommandStateBackend`, FEAT-013 Phase 2). As of FEAT-013 Phase 3, this is **real**, not a
manifest-only declaration: every `thonnas db-migrate` run against this entry tracks applied
migrations and acquires its lock directly in this Postgres database — there is no
`.state/{env}.json` file involved for this entry, ever (US-7).

### Technology Stack

- Plain `psql` invocations (the image already includes it) — no new client library, no new
  dependency. Each command is a single shell string in `thonnas-db.json`.
- `_thonnas_migrations`/`_thonnas_locks` tables, created on demand (see below) — no separate
  bootstrap migration or init step.

### Key Components

- `components/dbt-postgres/thonnas-db.json` — the entry's `migration_command` and 5
  `state_*` commands (the only files that implement this strategy for this component).
- `components/dbt-postgres/scripts/test-state-backend.sh` — local integration test driving
  these commands against a real, dockerized Postgres instance.
- `components/dbt-postgres/db-migrate/migrations/20261107223334-enable-pgcrypto-extension/`
  — this pipeline's first real, permanent migration unit.

---

## Code Patterns

### Basic Usage

```json
"state_get_command": "psql -v ON_ERROR_STOP=1 -q -Atc \"CREATE TABLE IF NOT EXISTS _thonnas_migrations (...); CREATE TABLE IF NOT EXISTS _thonnas_locks (...); SELECT coalesce(json_agg(row_to_json(t)), '[]') FROM (SELECT id, name, checksum, type, applied_at FROM _thonnas_migrations WHERE scope = '${STATE_SCOPE}' ORDER BY applied_at) t\""
```

Each of the 5 `state_*` commands is **self-bootstrapping**: it opens with
`CREATE TABLE IF NOT EXISTS _thonnas_migrations (...); CREATE TABLE IF NOT EXISTS
_thonnas_locks (...);` before its real operation, so the tracking tables never need a
separate init/bootstrap step — the chicken-and-egg problem (tables don't exist yet in a
fresh database) is solved by every command carrying its own DDL.

### Advanced Patterns

**Lock acquisition's exit-code contract (`state_lock_command`):**

```json
"state_lock_command": "psql -v ON_ERROR_STOP=1 -q -Atc \"...; INSERT INTO _thonnas_locks (scope, holder, acquired_at) VALUES ('${STATE_SCOPE}', '${STATE_LOCK_HOLDER}', now()) ON CONFLICT (scope) DO NOTHING RETURNING 1\" | grep -qx 1"
```

Plain `psql -c "... RETURNING 1"` always exits `0`, even when the `INSERT ... ON CONFLICT DO
NOTHING` inserts zero rows (lock already held) — a bare `RETURNING` clause is not itself an
error. The `| grep -qx 1` pipe is what turns "0 rows returned" into a non-zero exit, which is
the actual contract `dbmigrate-thonnas`'s `CommandStateBackend.tryLock()` depends on (exit 0
= acquired, nonzero = contended).

**`-q` is required on every `state_*` command**, not optional: without it, `psql`'s
multi-statement `CREATE TABLE IF NOT EXISTS ...` DDL prints `CREATE TABLE`/`NOTICE` tags to
stdout ahead of the real result, which breaks `state_get_command`'s JSON output (and would
have `CommandStateBackend.load()` silently treat every applied migration as unapplied).

---

## Configuration

### Required Settings

None beyond what `migration_command`/`init_command` already require.

### Environment Variables

Reuses the entry's existing `required_env`: `PGHOST`, `PGUSER`, `PGPASSWORD`, `PGDATABASE`
(plus `POSTGRES_USER`/`POSTGRES_PASSWORD`/`POSTGRES_DB` for the container's own init). No new
environment variables — `psql` reads these standard libpq variables implicitly, so no
`$DATABASE_URL`-style connection string is needed.

---

## Best Practices

- ✅ Always pass `-v ON_ERROR_STOP=1` on every `state_*`/`migration_command` invocation — a
  SQL error inside a multi-statement `-c`/`-f` run must fail loudly (AC-10.1), not be
  silently swallowed (the Postgres default).
- ✅ Always pass `-q` on the 5 `state_*` commands specifically, since their stdout is parsed
  as data (JSON) or an exit-code signal (lock), unlike `migration_command`, whose visible
  output is useful CI log context and does not need suppressing.
- ✅ Keep SQL string literals single-quoted inside a double-quoted shell argument (`-c
  "...'${PLACEHOLDER}'..."`) rather than introducing an extra `bash -c '...'` wrapper layer —
  a second shell parse re-interprets `$`-sequences inside nested double quotes and will
  corrupt placeholder-substituted SQL (found and fixed during Phase 3 — see
  `test-state-backend.sh`'s own commit history for the exact failure mode).

---

## Common Pitfalls

### ❌ Pitfall #1: wrapping a pipeline in an extra `bash -c` layer

**Wrong:**
```
bash -c 'psql -Atc "... VALUES ($$${STATE_SCOPE}$$, ...) ..." | grep -qx 1'
```
This double-parses the double-quoted SQL argument — the inner `bash -c` expands `$$` as its
own PID, corrupting the query (`trailing junk after numeric literal`).

**Correct:**
```
psql -v ON_ERROR_STOP=1 -q -Atc "... VALUES ('${STATE_SCOPE}', ...) ..." | grep -qx 1
```
A pipeline is valid syntax directly inside the one shell parse `exec()`/`/bin/sh -c` already
provides — no extra wrapper needed.

### ❌ Pitfall #2: omitting `-q` on `state_get_command`

**Wrong:** `psql -v ON_ERROR_STOP=1 -Atc "CREATE TABLE IF NOT EXISTS ...; SELECT ..."` —
stdout is `CREATE TABLE\nCREATE TABLE\n[{"id":...}]`, which is not valid JSON.

**Correct:** add `-q`, so stdout is exactly `[{"id":...}]`.

---

## Testing Strategy

### Unit Tests

None at the `dbt-postgres` component level — this component has no Node/TypeScript tooling.
Its own logic is entirely a `thonnas-db.json` registry entry; `dbmigrate-thonnas`'s own unit
tests (its repo) cover `CommandStateBackend`'s dispatch behavior against fake/SQLite-backed
commands.

### Integration Tests

`bash scripts/test-state-backend.sh` — brings up the real `docker-compose.yml` Postgres
service (isolated compose project name + host port) and drives the real `state_*` commands
and migration against it. Four independently runnable cases:
`--only dispatch|lock|failure|cross-runner`. Prefer this over mocking psql — a real engine
surfaces exit-code and stdout-shape bugs mocks can't (both pitfalls above were found this
way, not in review).

---

## Security Considerations

- ✅ Credentials travel only via environment variables already resolved for
  `migration_command` (`PGUSER`/`PGPASSWORD`) — no new credential-resolution path, no
  credentials ever appear in the command string itself or in logs.
- ✅ Migration/seed file names and checksums are developer-controlled (not external input),
  so direct string interpolation into SQL literals is an accepted, pre-existing risk
  posture matching `feature.design.md` Section 8's own illustrative SQL — not something this
  component's implementation newly introduces.

---

## Performance Optimization

Not a concern at this scale: `_thonnas_migrations`/`_thonnas_locks` are tiny, low-write
tables (one row per migration/seed unit, one row per lock-held scope) — no indexing or
partitioning beyond the primary keys already in the DDL is warranted.

---

## Related Strategies

- `db.migrations` (`dbmigrate-thonnas`) — the orchestrator this strategy's commands are
  dispatched from; see that component's own docs for `CommandStateBackend`'s dispatch
  contract (`StateBackend` interface, `resolveStateBackend`).
- `cicd.workflow` (`cicd-github-actions`) — `thonnas-cicd.json`'s `deploy` stage runs
  `thonnas db-migrate up --db dbt-postgres` after `identity.assume`/`infra.apply`, so this
  strategy's commands actually execute in CI once a project installs both.

---

## See Also

- [dbt-postgres.md](../dbt-postgres.md) - Full component/module documentation
- `thonnas-db.json` - the 5 `state_*` commands and `migration_command`, in full
- `scripts/test-state-backend.sh` - the real local integration test

