---
alwaysApply: true
description: 
---

# Component: Cache - Redis

## Summary

Redis cache for session management, caching, and low-latency data access for high-performance applications.

## When to Use

Use for session storage, caching frequently accessed data, and low-latency key-value operations.

**Specific Use Cases**:
- Session and authentication token storage
- API response caching
- Rate limiting counters
- Temporary data storage
- Pub/sub messaging for simple use cases
- Real-time leaderboards and counters
- Job queue backing store
- Distributed locks
- Application configuration caching

## When NOT to Use

Avoid for persistent data storage or when strong consistency is required.

**Anti-patterns**:
- Primary data storage (data loss on restart)
- Complex relational data (use relational database)
- Long-term data retention
- Strong ACID transaction requirements
- Large binary data storage

## Technology Stack

- **Database**: Redis 7.x
- **Protocol**: RESP (Redis Serialization Protocol)
- **Persistence**: RDB snapshots, AOF logs (optional)
- **Clustering**: Redis Sentinel, Redis Cluster (optional)

## Integration Points

- **APIs**: Session storage, cache layer for API responses
- **Authentication**: JWT token storage and validation
- **Rate Limiting**: Request rate tracking
- **Workers**: Job queue coordination

## Configuration

Redis configuration includes:
- Memory limits and eviction policies
- Persistence settings (RDB/AOF)
- Connection pool settings
- Security and authentication
- Replication and clustering

