---
paths:
  - components/dbmigrate-thonnas/**
---
# dbmigrate-thonnas

Component-agnostic database migration orchestrator. Discovers `thonnas-db.json`, plans/runs migrations, handles rollbacks, init scripts, and seeding across all database components.

**Root:** `components/dbmigrate-thonnas`

**Deep Dive:** [db-migrate.md](../../docs/db-migrate.md) - Full architecture, CLI commands, and registration format

**Strategies:**
- [`db.migrations`](../../docs/rules/strategies/dbmigrate-thonnas--db.migrations.md) - Migration lifecycle
- [`db.init`](../../docs/rules/strategies/dbmigrate-thonnas--db.init.md) - Database initialization
- [`db.seeding`](../../docs/rules/strategies/dbmigrate-thonnas--db.seeding.md) - Data seeding

## Lifecycle Context
- **Requirements:** [review](../../sdlc/planning.requirements.review.md)
