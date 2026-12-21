# dbt-mongo Component

MongoDB document database component for Thonnas applications. It provides a Docker Compose managed MongoDB service, exported connection configuration, generated/user-provided secrets, and migration hooks for MongoDB-backed modules.

## Features

- MongoDB 7.0 service for local and composed environments
- Exported internal host, port, database, auth source, and DSN values
- Generated MongoDB username and replica-set keyfile secrets
- One-shot init service that runs MongoDB initialization, migrations, and non-production seeds
- Replica set planning notes for production topology

## Install

Use this component from the workspace root through the Thonnas CLI:

```bash
thonnas component build components/dbt-mongo --yes --ai-provider inline
```

## Usage

Start the component as part of the project compose stack:

```bash
docker compose up dbt-mongo dbt-mongo-init
```

The development service exposes MongoDB on `DBT_MONGO_HOST_PORT` when set, defaulting to `27017`.

## Configuration

Primary exports are defined in `thonnas-config.json`:

- `DBT_MONGO_INTERNAL_DSN`
- `DBT_MONGO_INTERNAL_HOST`
- `DBT_MONGO_INTERNAL_PORT`
- `DBT_MONGO_DATABASE`
- `DBT_MONGO_AUTH_SOURCE`

Secrets are defined in `thonnas-secrets.json`:

- `DBT_MONGO_USERNAME`
- `DBT_MONGO_PASSWORD`
- `DBT_MONGO_KEYFILE`

### Staging / production (managed document store)

`thonnas-infra.json` selects `infra.db.document` (`engine: mongodb-compatible`) for staging and production. Those environments intentionally do **not** derive compose hostnames (`dbt-mongo`) into `DBT_MONGO_INTERNAL_*`.

Runtime connection for managed-host consumers (e.g. api-nest on Fargate):

1. **Preferred:** infra-cdk `DocumentToEcs` injects portable `THONNAS_DOCUMENT_HOST` / `PORT` / `USERNAME` / `PASSWORD`, `THONNAS_DOCUMENT_TLS=true`, and `THONNAS_DOCUMENT_SECRET_ARN` into the task. App packages map those into product config.
2. **Config resolve overlays:** after apply, resolve the DocDB Secrets Manager secret (same secret DocumentToEcs uses) and export host/port into non-secret config — never leave compose service names in staging/production `.env`.

Development and beta continue to use Compose + `DBT_MONGO_*` derivations.

## Migrations

Migration metadata lives in `thonnas-db.json`. The init service runs:

```bash
thonnas db-migrate init --db dbt-mongo
thonnas db-migrate up --db dbt-mongo
thonnas db-migrate seed --db dbt-mongo
```

Seeds are skipped in production or when `SEED_ON_INIT=false`.

## Testing

Build and pack the component from the workspace root:

```bash
thonnas component build components/dbt-mongo --yes --ai-provider inline
thonnas component pack components/dbt-mongo --yes
```

For runtime validation, start the MongoDB service and run migrations:

```bash
docker compose up dbt-mongo dbt-mongo-init
```

## Replica Set

The default development Compose service runs as a single MongoDB instance. See `docs/replica-set-setup.md` for production replica set guidance.

