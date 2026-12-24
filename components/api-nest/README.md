# api-nest Component

This is the API component built with NestJS and TypeScript.

## Features

- **Database Integration**: MongoDB with MikroORM (compose `DBT_MONGO_*` locally; `THONNAS_DOCUMENT_*` on managed-host Fargate)
- **Logging**: Winston logger with configurable transports (file, CloudWatch, Datadog, etc.)
- **API Documentation**: Swagger/OpenAPI documentation
- **Security**: Input validation, CORS configuration, PII sanitization
- **Graceful Shutdown**: Orphaned promise tracking for zero data loss during deployments
- **Distributed Tracing & APM**: OpenTelemetry integration for request tracing, performance monitoring, and service dependency mapping (vendor wiring installable as a Thonnas module)

## Managed document store (staging / production)

On `infra.container.managed-host`, infra-cdk `DocumentToEcs` injects portable env vars into the Fargate task:

- `THONNAS_DOCUMENT_HOST` / `PORT` / `USERNAME` / `PASSWORD` (from Secrets Manager)
- `THONNAS_DOCUMENT_TLS=true`
- `THONNAS_DOCUMENT_SECRET_ARN`

api-nest maps these to `database.document.*` (see `thonnas-config.json` `internal`) and prefers them over compose `DBT_MONGO_*` for host/user/password. When TLS is enabled, MikroORM uses the AWS RDS global CA bundle baked into the production image (`/etc/ssl/certs/rds-global-bundle.pem` via `driverOptions.tlsCAFile` and `NODE_EXTRA_CA_CERTS`). Local development/beta continue to use `DBT_MONGO_*` / `SECRET__DBT_MONGO_*` unchanged.

## Install

### Prerequisites

- Node.js 18.x or higher
- MongoDB
- Redis
- Docker (optional)

### Steps

1. Install dependencies:
```bash
npm install
```

2. Start the development server:
```bash
npm run start:dev
```

The API will be available at `http://localhost:3000`

## Usage

### API Documentation

Swagger documentation is available at `http://localhost:3000/api/docs`

## Environment Configuration

Copy `ENV.local` to `.env` and update the values as needed:

```bash
cp ENV.local .env
```

To generate `.env.<env>` for this component (consumed by Docker and `node-config`), run:

```bash
npm run config:resolve
```

Set `THONNAS_ENV` (defaults to `development`) before running the command if you need to resolve a different environment. The generated file is written to `.env.<env>` at the component root (e.g., `.env.development`) and is automatically referenced by Docker Compose.

### Key Environment Variables

- `MONGO_URI`: MongoDB connection string
- `PORT`: Server port (default: 3000)


## Testing

```bash
# Unit tests
npm run test

# E2E tests
npm run test:e2e

# Test coverage
npm run test:cov
```

## Development

### Code Quality

```bash
# Linting
npm run lint

# Formatting
npm run format
```

## Docker

### Development

```bash
docker-compose up api-nest
```

The API includes graceful shutdown support. During shutdown:
- `stop_grace_period: 30s` in docker-compose.yml allows time for cleanup
- Pending in-flight work completes before process terminates
- No data loss during container restarts

### Production

```bash
# Build production image
docker build --target production -t thonnas-api:latest .

# Run with graceful shutdown support
docker run -p 3000:3000 --stop-timeout 30 thonnas-api:latest
```


## Architecture

The API follows a modular architecture with the following structure:

```
src/
├── modules/             # Feature modules (installable `tm-*` units, added per project)
├── common/
│   └── thonnas/
│       ├── config/        # ThonnasConfig contract scaffolding
│       ├── email/         # ThonnasEmail contract scaffolding (noop by default)
│       ├── events/        # ThonnasEvents contract scaffolding (noop by default)
│       ├── health/        # Inlined API health checks
│       ├── logger/        # ThonnasLogger contract scaffolding
│       └── metrics/       # ThonnasMetrics contract scaffolding (noop by default)
├── config/             # Configuration management
└── i18n/               # Internationalization files
```

Feature modules live under `src/modules/` and are installed per project; this bare component ships with the
contract scaffolding under `src/common/thonnas/` and falls back to noop adapters until an installer wires a
vendor `*.wiring.*` module.

### Docker Compose

The docker-compose.yml includes:
- `stop_grace_period: 30s` for graceful shutdown
- Health checks for all services
- Volume mounts for hot reloading in development

### Environment Variables

Review the `thonnas-config.json` file which declares ENV VAR imports, exports, and internal vars.

## Troubleshooting

### Graceful Shutdown Not Working

1. Verify `app.enableShutdownHooks()` is called
2. Check `stop_grace_period` or `terminationGracePeriodSeconds` against the configured shutdown timeout
3. Monitor shutdown logs for pending promise count
4. Increase timeout if database writes are slow

## Contributing

1. Follow the existing code style
2. Write tests for new features (>90% coverage target)
3. Update documentation as needed
4. Ensure all tests pass before submitting
5. Update PRD task files when implementing features

