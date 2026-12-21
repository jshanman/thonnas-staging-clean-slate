# cache-redis Component

Redis cache and session store for Thonnas applications. This component provides a Docker Compose managed Redis service with password authentication, AOF persistence, and exported connection settings for downstream consumers.

**Component Key:** cache-redis  
**Component Type:** cache  
**Classification:** open-source

## Features

- Redis 7.2 (`redis:7.2-alpine`) on the shared `thonnas-network`
- Password-protected access with generated credentials
- AOF persistence via a named Docker volume
- Exported internal host and port configuration for other components
- Health checks for compose orchestration

## Install

Use this component from the workspace root through the Thonnas CLI:

```bash
thonnas component build . --yes --ai-provider inline
```

Ensure `@thonnas/infra-docker` is installed so the compose network and shared infrastructure resolve correctly.

## Usage

Start Redis as part of the project compose stack:

```bash
docker compose up cache-redis
```

The development service exposes Redis on `CACHE_REDIS_HOST_PORT` when set, defaulting to `6379`.

Downstream components connect using the exported host, port, and password:

- Host: `CACHE_REDIS_INTERNAL_HOST` (default `cache-redis`)
- Port: `CACHE_REDIS_INTERNAL_PORT` (default `6379`)
- Password: `CACHE_REDIS_PASSWORD`

## Configuration

Primary exports are defined in `thonnas-config.json`:

- `CACHE_REDIS_INTERNAL_HOST`
- `CACHE_REDIS_INTERNAL_PORT`

Secrets are defined in `thonnas-secrets.json`:

- `CACHE_REDIS_PASSWORD`

Additional runtime settings live under `config/`.

## Implements Strategies

- `storage.key-value`
- `cache.redis`
- `cache.distributed`

## Docker Service

Service name: `cache-redis`  
Image: `redis:7.2-alpine`

## Testing

Build and pack the component from the workspace root:

```bash
thonnas component build . --yes --ai-provider inline
thonnas component pack . --yes
```

For runtime validation, start Redis and confirm the service is healthy:

```bash
docker compose up cache-redis
docker compose ps cache-redis
```

Redis listens on port `6379` by default.

