# MongoDB Replica Set Setup

This document describes how to add a MongoDB replica set to the dbt-mongo component. It is intended for AI/developers adding production replica set support via Docker Compose.

## Overview

A replica set provides high availability and read scaling. Use a 3-node topology: primary, secondary, and arbiter.

## Prerequisites

- Environment variables: `SECRET__DBT_MONGO_USERNAME`, `SECRET__DBT_MONGO_PASSWORD`, `SECRET__DBT_MONGO_KEYFILE`
- Shared keyfile content in `SECRET__DBT_MONGO_KEYFILE` for authentication between nodes
- Each node started with `--replSet <name>` and `--keyFile <path>`

## Docker Compose Services

Add these services to `docker-compose.yml`. Use `profiles: [replica]` so they are optional (start with `docker compose --profile replica up -d`).

### Primary

```yaml
dbt-mongo-primary:
  profiles:
    - replica
  image: mongo:7.0
  container_name: dbt-mongo-primary
  restart: unless-stopped
  env_file:
    - ./.env.${THONNAS_ENV:-development}
  entrypoint:
    - /bin/bash
    - -c
    - |
      set -euo pipefail
      export MONGO_INITDB_ROOT_USERNAME="$$SECRET__DBT_MONGO_USERNAME"
      export MONGO_INITDB_ROOT_PASSWORD="$$SECRET__DBT_MONGO_PASSWORD"
      export MONGO_INITDB_DATABASE="$${DBT_MONGO_DATABASE:-thonnas}"
      if [ ! -f /data/configdb/keyfile ]; then
        umask 077
        echo "$$SECRET__DBT_MONGO_KEYFILE" > /data/configdb/keyfile
        chmod 400 /data/configdb/keyfile
      fi
      exec /usr/local/bin/docker-entrypoint.sh mongod \
        --replSet "$${DBT_MONGO_REPLICA_SET:-rs0}" \
        --bind_ip_all \
        --keyFile /data/configdb/keyfile
  ports:
    - "${DBT_MONGO_HOST_PORT:-27017}:27017"
  environment:
    DBT_MONGO_REPLICA_SET: ${DBT_MONGO_REPLICA_SET:-rs0}
    DBT_MONGO_DATABASE: ${DBT_MONGO_DATABASE:-thonnas}
  volumes:
    - mongodb_primary:/data/db
  networks:
    thonnas-network:
      aliases:
        - dbt-mongo
  labels:
    - "com.thonnas.component=dbt-mongo"
```

### Secondary

```yaml
dbt-mongo-secondary:
  profiles:
    - replica
  image: mongo:7.0
  container_name: dbt-mongo-secondary
  restart: unless-stopped
  env_file:
    - ./.env.${THONNAS_ENV:-development}
  entrypoint:
    - /bin/bash
    - -c
    - |
      set -euo pipefail
      if [ ! -f /data/configdb/keyfile ]; then
        umask 077
        echo "$$SECRET__DBT_MONGO_KEYFILE" > /data/configdb/keyfile
        chmod 400 /data/configdb/keyfile
      fi
      exec /usr/local/bin/docker-entrypoint.sh mongod \
        --replSet "$${DBT_MONGO_REPLICA_SET:-rs0}" \
        --bind_ip_all \
        --keyFile /data/configdb/keyfile
  depends_on:
    - dbt-mongo-primary
  environment:
    DBT_MONGO_REPLICA_SET: ${DBT_MONGO_REPLICA_SET:-rs0}
  volumes:
    - mongodb_secondary:/data/db
  networks:
    - thonnas-network
  labels:
    - "com.thonnas.component=dbt-mongo"
```

### Arbiter

```yaml
dbt-mongo-arbiter:
  profiles:
    - replica
  image: mongo:7.0
  container_name: dbt-mongo-arbiter
  restart: unless-stopped
  env_file:
    - ./.env.${THONNAS_ENV:-development}
  entrypoint:
    - /bin/bash
    - -c
    - |
      set -euo pipefail
      if [ ! -f /data/configdb/keyfile ]; then
        umask 077
        echo "$$SECRET__DBT_MONGO_KEYFILE" > /data/configdb/keyfile
        chmod 400 /data/configdb/keyfile
      fi
      exec /usr/local/bin/docker-entrypoint.sh mongod \
        --replSet "$${DBT_MONGO_REPLICA_SET:-rs0}" \
        --bind_ip_all \
        --keyFile /data/configdb/keyfile
  depends_on:
    - dbt-mongo-primary
  environment:
    DBT_MONGO_REPLICA_SET: ${DBT_MONGO_REPLICA_SET:-rs0}
  volumes:
    - mongodb_arbiter:/data/db
  networks:
    - thonnas-network
  labels:
    - "com.thonnas.component=dbt-mongo"
```

### Volumes

```yaml
volumes:
  mongodb_primary:
    driver: local
  mongodb_secondary:
    driver: local
  mongodb_arbiter:
    driver: local
```

Ensure the primary has network alias `dbt-mongo` so consumers can connect without code changes.

## Initialization Script

After the three containers are running, run an init script to initiate the replica set and create the admin user. Adapt this for your deployment pipeline:

```bash
#!/usr/bin/env bash
set -euo pipefail

PRIMARY_HOST="${PRIMARY_HOST:-dbt-mongo-primary}"
SECONDARY_HOST="${SECONDARY_HOST:-dbt-mongo-secondary}"
ARBITER_HOST="${ARBITER_HOST:-dbt-mongo-arbiter}"
REPLICA_SET="${DBT_MONGO_REPLICA_SET:-rs0}"
AUTH_DB="${DBT_MONGO_AUTH_DB:-admin}"
MONGO_USER="${DBT_MONGO_USERNAME:-admin}"
MONGO_PASS="${DBT_MONGO_PASSWORD:-local-dev-password}"

# Wait for primary to accept connections (retry loop)
MONGOSH_AUTH_ARGS=(--host "${PRIMARY_HOST}" --username "${MONGO_USER}" --password "${MONGO_PASS}" --authenticationDatabase "${AUTH_DB}")
MONGOSH_NOAUTH_ARGS=(--host "${PRIMARY_HOST}")

# Check if already initialized
if mongosh "${MONGOSH_NOAUTH_ARGS[@]}" --quiet --eval "rs.status().ok" 2>/dev/null | grep -q "^1$"; then
  echo "Replica set already initialized; skipping"
  exit 0
fi

# Initiate replica set with 3 members
mongosh "${MONGOSH_NOAUTH_ARGS[@]}" --quiet <<EOF
rs.initiate({
  _id: "${REPLICA_SET}",
  members: [
    { _id: 0, host: "${PRIMARY_HOST}:27017", priority: 2 },
    { _id: 1, host: "${SECONDARY_HOST}:27017", priority: 1 },
    { _id: 2, host: "${ARBITER_HOST}:27017", arbiterOnly: true }
  ]
});
EOF

# Create admin user
mongosh "${MONGOSH_NOAUTH_ARGS[@]}" --quiet <<EOF
const user = "${MONGO_USER}";
const pass = "${MONGO_PASS}";
const authDb = "${AUTH_DB}";
const admin = db.getSiblingDB(authDb);
if (!admin.getUser(user)) {
  admin.createUser({ user, pwd: pass, roles: ["root"] });
}
EOF

echo "Replica set initialized. Run thonnas db-migrate up --db dbt-mongo to apply migrations."
```

## Connection String

```
mongodb://dbt-mongo:27017,dbt-mongo-secondary:27017,dbt-mongo-arbiter:27017/?replicaSet=rs0
```

## Infra and Config Changes for Consumers

1. **Environment**: Set `THONNAS_ENV` to production/staging (not development). The `environments.development` block uses standalone DSN; the default derivation produces the replica set DSN.

2. **Config regeneration**: Run `thonnas config resolve --env production` so `.env` files contain the correct `DBT_MONGO_INTERNAL_DSN`.

3. **thonnas-infra.json**: Ensure the DSN derivation for replica set environments uses `options.standalone: false` (or omit it). The default block in `dbt-mongo/thonnas-infra.json` already defines replica set; `environments.development` overrides with standalone.

4. **Consumer depends_on**: Update api-nest, api-growthbook, etc. to depend on `dbt-mongo-primary` with `condition: service_started` when using the replica profile.

## See Also

- [MongoDB Replica Set Documentation](https://www.mongodb.com/docs/manual/replication/)

