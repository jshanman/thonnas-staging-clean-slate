# dbt-postgres Component

PostgreSQL relational database component for Thonnas applications. It provides a Docker Compose managed Postgres service, exported connection configuration, generated credentials, and migration hooks for SQL-backed modules.

## Features

- PostgreSQL 16 service for local and composed environments
- Exported internal host, port, database, URL, and DSN values
- Generated Postgres admin and readonly credentials
- One-shot init service that creates users, runs migrations, and runs non-production seeds
- Migration templates for SQL up/down workflows

## Install

Use this component from the workspace root through the Thonnas CLI:

```bash
thonnas component build components/dbt-postgres --yes --ai-provider inline
```

## Usage

Start the component as part of the project compose stack:

```bash
docker compose up dbt-postgres dbt-postgres-init
```

The development service exposes Postgres on `DBT_POSTGRES_HOST_PORT` when set, defaulting to `5432`.

## Configuration

Primary exports are defined in `thonnas-config.json` and `thonnas-infra.json`:

- `DBT_POSTGRES_INTERNAL_HOST`
- `DBT_POSTGRES_INTERNAL_PORT`
- `DBT_POSTGRES_DATABASE`
- `DBT_POSTGRES_INTERNAL_URL`
- `DBT_POSTGRES_INTERNAL_DSN`

Secrets are defined in `thonnas-secrets.json`:

- `DBT_POSTGRES_USERNAME`
- `DBT_POSTGRES_PASSWORD`
- `DBT_POSTGRES_READONLY_USERNAME`
- `DBT_POSTGRES_READONLY_PASSWORD`

## Migrations

Migration metadata lives in `thonnas-db.json`. The init service runs:

```bash
thonnas db-migrate init --db dbt-postgres
thonnas db-migrate up --db dbt-postgres
thonnas db-migrate seed --db dbt-postgres
```

Seeds are skipped in production or when `SEED_ON_INIT=false`.

## Testing

Build and pack the component from the workspace root:

```bash
thonnas component build components/dbt-postgres --yes --ai-provider inline
thonnas component pack components/dbt-postgres --yes
```

For runtime validation, start the Postgres service and run migrations:

```bash
docker compose up dbt-postgres dbt-postgres-init
```

