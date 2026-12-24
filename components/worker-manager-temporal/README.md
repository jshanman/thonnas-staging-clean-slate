# worker-manager-temporal Component

Temporal workflow orchestration server for Thonnas applications. This component runs the Temporal auto-setup service backed by PostgreSQL from `dbt-postgres`, exports connection settings for worker components, and coordinates durable workflows across the stack.

**Component Key:** worker-manager-temporal  
**Component Type:** worker-manager  
**Classification:** open-source

## Features

- Temporal server (`temporalio/auto-setup:latest`) on the shared `thonnas-network`
- PostgreSQL persistence via imported `dbt-postgres` host, port, and credentials
- Exported host, port, endpoint, namespace, and task queue configuration
- Health checks and compose labels for Thonnas orchestration

## Install

Use this component from the workspace root through the Thonnas CLI:

```bash
thonnas component build . --yes --ai-provider inline
```

Ensure `@thonnas/dbt-postgres` and `@thonnas/infra-docker` are installed so database imports and the compose network resolve correctly.

## Usage

Start Temporal after PostgreSQL is initialized:

```bash
docker compose up dbt-postgres dbt-postgres-init worker-manager-temporal
```

Worker implementations in application components (for example `api-go`) connect to the exported endpoint (default `worker-manager-temporal:7233`) using the configured namespace and task queue.

Compatible modules:

- `tm-user-count`
- `tm-user-attribution`

## Configuration

Primary exports are defined in `thonnas-config.json`:

- `WORKER_MANAGER_TEMPORAL_INTERNAL_HOST`
- `WORKER_MANAGER_TEMPORAL_INTERNAL_PORT`
- `WORKER_MANAGER_TEMPORAL_ENDPOINT`
- `WORKER_MANAGER_TEMPORAL_NAMESPACE`
- `WORKER_MANAGER_TEMPORAL_TASK_QUEUE`

Secrets are imported from `dbt-postgres` via `thonnas-secrets.json`:

- `DBT_POSTGRES_USERNAME`
- `DBT_POSTGRES_PASSWORD`

Additional runtime settings live under `config/`.

## Implements Strategies

- `workflow-orchestration`
- `scheduled-job`
- `worker.temporal`
- `workflow.orchestration`
- `workflow.state-management`
- `observe.metrics.portable`
- `observe.metrics.otel`

## Architecture

This component is the Temporal server/orchestrator. Worker process implementations belong in application components (for example `api-go`), which register workflows and activities against the exported endpoint.

## Testing

Build and pack the component from the workspace root:

```bash
thonnas component build . --yes --ai-provider inline
thonnas component pack . --yes
```

For runtime validation, start PostgreSQL and Temporal, then confirm the service is healthy:

```bash
docker compose up dbt-postgres dbt-postgres-init worker-manager-temporal
docker compose ps worker-manager-temporal
```

The server exposes gRPC on port `7233` by default.

