---
root: false
targets: ["*"]
globs:
  - "components/cache-redis/**"
---

# cache-redis

Redis cache for session management, caching, rate limiting, and low-latency key-value operations. Supports distributed locks and pub/sub.

**Root:** `components/cache-redis`

**Strategies:**
- [`cache.redis`](../../docs/rules/strategies/cache-redis--cache.redis.md) - Redis patterns
- [`cache.distributed`](../../docs/rules/strategies/cache-redis--cache.distributed.md) - Distributed caching
- [`storage.key-value`](../../docs/rules/strategies/cache-redis--storage.key-value.md) - Key-value operations

## Lifecycle Context
- **Requirements:** [review](../../sdlc/planning.requirements.review.md)

