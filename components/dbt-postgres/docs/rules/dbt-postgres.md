---
alwaysApply: true
description: 
---

# Component: Database - PostgreSQL

## Summary

PostgreSQL relational database providing ACID transactions and complex query capabilities for transactional and analytical workloads.

## When to Use

Use for analytics data, relational data requiring ACID transactions, or when complex SQL queries are needed.

**Specific Use Cases**:
- Transactional application data
- Analytics and reporting data
- User and account management
- Workflow state persistence
- Experiment and A/B test results
- Complex relational data models
- Data requiring strong consistency
- Financial and audit data
- Time-series data with SQL queries

## When NOT to Use

Avoid for simple key-value storage or when document model is more appropriate.

**Anti-patterns**:
- Simple key-value data (use cache/Redis)
- Highly denormalized document data (use MongoDB)
- Temporary session data (use cache)
- Unstructured data without schema
- When schema flexibility is critical

## Technology Stack

- **Database**: PostgreSQL 16.x
- **Extensions**: PostGIS (spatial), pg_stat_statements, pgcrypto
- **ORM Support**: TypeORM, Prisma, SQLAlchemy
- **Replication**: Streaming replication, logical replication

## Integration Points

- **APIs**: Primary data persistence layer
- **Workers**: Background job data storage
- **Analytics**: Reporting and aggregation queries
- **Workflow Engines**: Durable workflow state persistence

## Configuration

PostgreSQL configuration includes:
- Connection pooling settings
- Memory and performance tuning
- Replication and backup strategies
- Security and authentication
- Database roles and permissions
- Index optimization

