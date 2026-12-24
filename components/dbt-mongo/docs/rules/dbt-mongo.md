---
alwaysApply: true
description: 
---

# Component: Database - MongoDB

## Summary

MongoDB document database for application data storage with flexible schema and nested document support.

## When to Use

Use for document storage, flexible schema requirements, and when NoSQL data model fits the use case.

**Specific Use Cases**:
- Document-oriented application data
- Flexible schema requirements
- Nested and hierarchical data structures
- Content management systems
- User profiles and preferences
- Product catalogs
- Log and event data
- Mobile app backend storage
- Prototype and MVP development

## When NOT to Use

Avoid when strong ACID transactions or complex relational queries are required.

**Anti-patterns**:
- Complex multi-table joins
- Strong ACID transaction requirements
- Highly relational data models
- Financial transactions requiring strict consistency
- When SQL reporting tools are mandatory

## Technology Stack

- **Database**: MongoDB 7.x
- **Query Language**: MongoDB Query Language (MQL)
- **ODM Support**: Mongoose, Prisma
- **Replication**: Replica sets
- **Sharding**: Horizontal scaling support

## Integration Points

- **APIs**: Document storage for business logic
- **Feature Flags**: Feature flag configuration storage
- **Applications**: Flexible data persistence

## Configuration

MongoDB configuration includes:
- Connection string and authentication
- Replica set configuration
- Sharding strategies
- Index optimization
- Security and access control
- Backup and recovery policies

