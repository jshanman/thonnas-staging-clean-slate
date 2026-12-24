---
root: false
targets: ["*"]
globs:
  - "components/dbt-postgres/**"
---

# dbt-postgres

PostgreSQL relational database with ACID transactions, complex queries, and analytics support. Primary transactional store.

**Root:** `components/dbt-postgres`

**Strategies:**
- [`storage.postgres`](../../docs/rules/strategies/dbt-postgres--storage.postgres.md) - PostgreSQL patterns
- [`storage.relational`](../../docs/rules/strategies/dbt-postgres--storage.relational.md) - Relational modeling
- [`storage.migrations`](../../docs/rules/strategies/dbt-postgres--storage.migrations.md) - Schema migrations
- [`data.etl.dbt`](../../docs/rules/strategies/dbt-postgres--data.etl.dbt.md) - ETL patterns

## Lifecycle Context
- **Requirements:** [review](../../sdlc/planning.requirements.review.md)

