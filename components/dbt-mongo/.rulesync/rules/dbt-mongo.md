---
root: false
targets: ["*"]
globs:
  - "components/dbt-mongo/**"
---

# dbt-mongo

MongoDB document database for flexible schema, nested documents, and NoSQL data models. Use for content, profiles, catalogs.

**Root:** `components/dbt-mongo`

**Strategies:**
- [`storage.mongodb`](../../docs/rules/strategies/dbt-mongo--storage.mongodb.md) - MongoDB patterns
- [`storage.nosql.document`](../../docs/rules/strategies/dbt-mongo--storage.nosql.document.md) - Document store
- [`data.etl.dbt`](../../docs/rules/strategies/dbt-mongo--data.etl.dbt.md) - ETL patterns

## Lifecycle Context
- **Requirements:** [review](../../sdlc/planning.requirements.review.md)

