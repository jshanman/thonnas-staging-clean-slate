# api-nest: Task Draft Guidance

When generating implementation tasks that involve the NestJS backend API, follow these NestJS-specific patterns and conventions.

## NestJS Task Placement (CRITICAL)

Tasks targeting `api-nest` fall into three categories:

### Marketplace Module Tasks (`tm-*` prefix)

For features from Thonnas marketplace modules (installed via `thonnas` CLI), paths go under `src/modules/tm-{name}/`.

### Local Module Tasks (no prefix)

For business use cases implemented directly (not from marketplace), paths go under `src/modules/{name}/`. These follow the same internal structure but without the `tm-` prefix.

### Component-Level Tasks

For application shell work — startup, configuration, lifecycle, framework setup — paths go directly in the component (e.g., `src/main.ts`, `src/config/`, `Dockerfile`, `thonnas-config.json`). This also applies when creating or scaffolding a new `api-nest` component from scratch.

### Standard Module Files

For each module feature (marketplace or local), tasks should cover (as applicable):

| File | Purpose | Task Pattern |
|------|---------|-------------|
| `{module}.module.ts` | Module registration | Register providers, controllers, imports |
| `{module}.controller.ts` | HTTP endpoints | Define routes, apply guards, use DTOs |
| `{module}.service.ts` | Business logic | Implement operations, inject dependencies |
| `dto/{action}.dto.ts` | Input validation | Define class-validator decorators |
| `entities/{name}.entity.ts` | Database entity | Define TypeORM/Mongoose schema |
| `{module}.spec.ts` | Unit tests | Test service and controller |

### File Path Convention

```
# Marketplace module (tm-* prefix)
api-nest/src/modules/tm-{module-name}/
├── tm-{module-name}.module.ts
├── ...

# Local module (no prefix)
api-nest/src/modules/{module-name}/
├── {module-name}.module.ts
├── {module-name}.controller.ts
├── {module-name}.service.ts
├── dto/
│   ├── create-{entity}.dto.ts
│   └── update-{entity}.dto.ts
├── entities/
│   └── {entity}.entity.ts
└── __tests__/
    └── {module-name}.spec.ts
```

## Configuration Tasks (CRITICAL)

- [ ] **ConfigService only**: Tasks MUST specify `ConfigService` usage for all configuration
- [ ] **NEVER `process.env`**: Flag any task that references `process.env` directly
- [ ] **Naming convention**: Config keys follow `{TYPE}_{NAME}_{VAR}` (e.g., `API_NEST_HOST`, `DBT_POSTGRES_PORT`)

## Authentication & Authorization Tasks

Every endpoint task MUST specify its auth requirement:

| Auth Level | Guard | Usage |
|-----------|-------|-------|
| `public` | None | Open endpoints (health, login) |
| `authenticated` | `@UseGuards(JwtAuthGuard)` | Logged-in users |
| `admin` | `@UseGuards(JwtAuthGuard, RolesGuard)` | Admin only |
| `owner` | `@UseGuards(JwtAuthGuard, OwnerGuard)` | Resource owner only |

- [ ] **Auth level per endpoint**: Every controller task specifies which guard(s) to apply
- [ ] **DTO validation**: Every endpoint accepting input has a DTO task with class-validator decorators

## Dependency Injection Patterns

- [ ] **Service injection**: Use `@Injectable()` and constructor injection in services
- [ ] **Cross-module access**: Via exported services only (NOT repositories)
- [ ] **No circular dependencies**: Module imports must be acyclic
- [ ] **Repository pattern**: Repositories stay within their module, services provide cross-module API

## Database Tasks

- [ ] **Entities within module**: Entity files MUST be in `entities/` within the domain module (marketplace or local), NOT in `src/entities/`
- [ ] **Migrations**: Include migration tasks for schema changes (both up and down scripts)
- [ ] **Indexes**: Index tasks for foreign keys and frequently queried columns
- [ ] **Transactions**: Tasks involving multi-entity writes must specify transaction boundaries
- [ ] **Parameterized queries**: All queries must use parameterized queries (no SQL injection risk)

## Testing Tasks

- [ ] **Unit tests per service**: Every service task should have a corresponding test task
- [ ] **Controller integration tests**: Test endpoints with supertest
- [ ] **DTO validation tests**: Test validation rules
- [ ] **Mock strategy**: Specify what to mock (repositories, external services)

## Observability Tasks

- [ ] **Structured logging**: Use NestJS Logger with appropriate log levels
- [ ] **OTEL instrumentation**: Spans for service methods that handle UseCase actions
- [ ] **Health check**: Endpoint at `/health` for container health monitoring
- [ ] **UseCase annotations**: `@usecase` and `@action` comments on service methods touching UseCase data

