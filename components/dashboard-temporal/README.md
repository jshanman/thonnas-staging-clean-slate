# dashboard-temporal Component

Temporal Web UI for monitoring and managing workflows in Thonnas applications. This component runs the official Temporal UI, connects to `worker-manager-temporal`, and exposes a browser-based interface for workflow inspection, debugging, and operational visibility.

**Component Key:** dashboard-temporal  
**Component Type:** dashboard  
**Classification:** open-source

## Features

- Temporal Web UI (`temporalio/ui:2.51.0`) on the shared `thonnas-network`
- Connection to Temporal server via imported `worker-manager-temporal` endpoint
- CORS configuration for local development access
- Health-gated startup that waits for `worker-manager-temporal` to be ready

## Install

Use this component from the workspace root through the Thonnas CLI:

```bash
thonnas component build components/dashboard-temporal --yes --ai-provider inline
```

Ensure `@thonnas/worker-manager-temporal`, `@thonnas/infra-docker`, and related dependencies are installed so Temporal endpoint imports and the compose network resolve correctly.

## Usage

Start the dashboard after PostgreSQL and Temporal are running:

```bash
docker compose up dbt-postgres dbt-postgres-init worker-manager-temporal dashboard-temporal
```

Open the Web UI at http://localhost:8088 (or the host port set by `DASHBOARD_TEMPORAL_HOST_PORT`).

The UI reads Temporal connection settings from the generated `.env.<env>` file and connects to the imported `WORKER_MANAGER_TEMPORAL_ENDPOINT`.

## Configuration

Primary imports are defined in `thonnas-config.json`:

- `WORKER_MANAGER_TEMPORAL_ENDPOINT` (cloned to `TEMPORAL_ADDRESS`)

Internal settings:

- `TEMPORAL_CORS_ORIGIN` — CORS origin for the Temporal UI (default `http://localhost:8088`)

Additional runtime settings live under `config/`.

## Implements Strategies

- `observe.dashboard`
- `ui.dashboard`
- `observe.monitoring`
- `workflow.visualization`

## Docker Service

Service name: `dashboard-temporal`  
Image: `temporalio/ui:2.51.0`

## Testing

Build and pack the component from the workspace root:

```bash
thonnas component build components/dashboard-temporal --yes --ai-provider inline
thonnas component pack components/dashboard-temporal --yes
```

For runtime validation, start PostgreSQL, Temporal, and the dashboard, then confirm the UI loads:

```bash
docker compose up dbt-postgres dbt-postgres-init worker-manager-temporal dashboard-temporal
docker compose ps dashboard-temporal
```

The Web UI is available on port `8088` by default.

