# DBT-Postgres: Requirements Review Checklist

Review the feature.md for PostgreSQL database considerations.

## Schema Design (CRITICAL)

- [ ] Entity relationships documented
- [ ] Primary keys and foreign keys identified
- [ ] Indexes for query patterns considered
- [ ] Data types appropriate for use case

**Flag as CRITICAL if:**
- Data features lack schema definition
- No relationship mapping for related entities

## Data Integrity (CRITICAL)

- [ ] Constraints defined (NOT NULL, UNIQUE, CHECK)
- [ ] Referential integrity requirements documented
- [ ] Cascade behavior specified (DELETE, UPDATE)

**Flag as CRITICAL if:**
- Critical data lacks integrity constraints
- No cascade behavior for related data deletion

## Query Performance (IMPORTANT)

- [ ] Expected query patterns documented
- [ ] Index requirements identified
- [ ] Pagination strategy for large tables
- [ ] Query complexity considerations

**Flag as IMPORTANT if:**
- Reporting features lack query optimization
- No pagination for large data sets

## Migration Strategy (IMPORTANT)

- [ ] Migration approach defined (reversible)
- [ ] Data migration for existing data considered
- [ ] Zero-downtime migration requirements

**Flag as IMPORTANT if:**
- Schema changes lack migration plan
- Breaking changes not flagged

## Transactions (IMPORTANT)

- [ ] Transaction boundaries identified
- [ ] Isolation level requirements specified
- [ ] Deadlock prevention considered

**Flag as IMPORTANT if:**
- Multi-step operations lack transaction requirements
- Concurrent access not considered

## Backup & Recovery (NICE-TO-HAVE)

- [ ] Backup requirements documented
- [ ] Point-in-time recovery needs
- [ ] Data retention policies

**Flag as NICE-TO-HAVE if:**
- Critical data lacks backup requirements

