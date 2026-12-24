# api-nest: Architecture Draft Guidance

When generating architecture designs that affect the NestJS backend API, follow these patterns and constraints.
## Module Ownership (CRITICAL)

Place new code/concepts **only** in the module that owns them. Prefer matching installed/planned `tm-*`. Do **not** dump custom needs into unrelated modules (e.g. online-user-count ∉ `tm-user`). If none owns it, plan a **project-level (non-`tm-*`) module** with ownership + in/out-of-scope declared.

- [ ] Owning module identified (or new project-level module with declared scope)
- [ ] Unrelated modules not used as dump sites

---

## Module & Component Structure (MANDATORY)

### Module Structure

Business logic lives in modules inside the component. **Marketplace modules** (from `thonnas` CLI) use a `tm-*` prefix. **Local modules** (project-specific business logic) have no prefix.

```
# Marketplace module (installed via thonnas CLI)
api-nest/src/modules/tm-{name}/
├── tm-{name}.module.ts      # Module declaration
├── tm-{name}.controller.ts  # HTTP handlers
├── tm-{name}.service.ts     # Business logic
├── ...

# Local module (project-specific, no tm- prefix)
api-nest/src/modules/{name}/
├── {name}.module.ts          # Module declaration
├── {name}.controller.ts      # HTTP handlers
├── {name}.service.ts         # Business logic
├── ...

# Both share the same internal structure:
├── dto/                     # Request/response DTOs
│   ├── create-{name}.dto.ts
│   └── update-{name}.dto.ts
├── entities/                # TypeORM entities
│   └── {name}.entity.ts
├── interfaces/              # TypeScript interfaces
└── __tests__/               # Module-specific tests
```

### Component-Level Structure

The component itself (application shell, config, lifecycle) lives outside modules:

```
api-nest/
├── src/
│   ├── config/              # Application configuration
│   ├── common/              # Shared utilities (no business logic)
│   ├── main.ts              # Application bootstrap
│   └── app.module.ts        # Root module registration
├── Dockerfile
├── thonnas-package.json
└── thonnas-config.json
```

## Architecture Patterns (CRITICAL)

- [ ] **Repository → Service → Handler**: Data flows from repository through service to controller
- [ ] **Dependency injection via NestJS**: Use `@Injectable()` and constructor injection
- [ ] **ConfigService for config**: NEVER use `process.env` directly — always use `ConfigService`
- [ ] **Cross-module via services**: Access other modules through their service interface, NEVER import repositories directly
- [ ] **DTOs for validation**: All request bodies validated via class-validator DTOs
- [ ] **Guards for auth**: Use `@UseGuards(JwtAuthGuard)` for protected endpoints

## Strategy Implementation Patterns

When the design selects strategies implemented by `api-nest`:

| Strategy | api-nest Pattern |
|----------|-----------------|
| `comms.http.rest` | NestJS controllers with decorators (`@Get`, `@Post`, etc.) |
| `auth.jwt` | Passport.js + `@nestjs/jwt` via JwtAuthGuard |
| `storage.relational` | TypeORM entities + repository pattern |
| `storage.document` | Mongoose schemas + repository pattern |
| `observe.metrics.otel` | `@opentelemetry/sdk-node` auto-instrumentation |
| `observe.logging.structured` | NestJS Logger with structured JSON format |
| `config.env` | `@nestjs/config` ConfigService |

## API Design Requirements

- [ ] RESTful resource naming (nouns, not verbs): `/users`, `/users/:id`
- [ ] Standard HTTP methods: GET (read), POST (create), PUT/PATCH (update), DELETE (remove)
- [ ] Pagination for list endpoints: `?page=1&limit=20`
- [ ] Consistent error response format: `{ statusCode, message, error }`
- [ ] OpenAPI/Swagger annotations via `@nestjs/swagger` decorators
- [ ] Versioning strategy if breaking changes needed

## Database Design Requirements

- [ ] Entity relationships documented (OneToMany, ManyToOne, etc.)
- [ ] Indexes on foreign keys and frequently queried columns
- [ ] Migration scripts (up + down) for all schema changes
- [ ] Transaction boundaries identified for multi-entity operations

## Auth Requirements per Endpoint

Every endpoint MUST declare its auth level:

| Level | Guard | Description |
|-------|-------|-------------|
| `public` | None | No authentication needed |
| `authenticated` | `JwtAuthGuard` | Valid JWT required |
| `admin` | `JwtAuthGuard + RolesGuard` | Admin role required |
| `owner` | `JwtAuthGuard + OwnerGuard` | Resource owner only |

## Observability Requirements

- [ ] UseCase annotations: `@usecase` and `@action` comments on service methods touching UseCase data
- [ ] OTEL span attributes: `usecase.uuid`, `usecase.name`, `usecase.version`, `usecase.action`
- [ ] Structured log format with correlation IDs
- [ ] Health check endpoint: `GET /health`

