# api-nest: Coding Draft Guidance

When implementing tasks that target the NestJS backend API, follow these NestJS-specific patterns and conventions.

## Module Structure (CRITICAL)

### Marketplace Module (`tm-*` prefix)

```
api-nest/src/modules/tm-{name}/
├── tm-{name}.module.ts          # Module registration
├── tm-{name}.controller.ts      # HTTP endpoints
├── tm-{name}.service.ts         # Business logic
├── dto/
│   ├── create-{entity}.dto.ts   # Input validation
│   └── update-{entity}.dto.ts
├── entities/
│   └── {entity}.entity.ts       # Database entity
└── __tests__/
    └── tm-{name}.spec.ts        # Unit tests
```

### Local Module (no prefix)

```
api-nest/src/modules/{name}/
├── {name}.module.ts
├── {name}.controller.ts
├── {name}.service.ts
├── dto/
├── entities/
└── __tests__/
```

### Component-Level

Application shell files: `src/main.ts`, `src/app.module.ts`, `src/config/`, `Dockerfile`, `thonnas-config.json`.

## Configuration (CRITICAL)

**ALWAYS use `ConfigService` — NEVER use `process.env` directly.**

```typescript
// @intent Inject config for database connection settings
@Injectable()
export class HealthService {
  private readonly dbHost: string;

  constructor(private readonly configService: ConfigService) {
    this.dbHost = this.configService.get<string>('DBT_POSTGRES_HOST');
  }
}
```

**Config key naming:** `{TYPE}_{NAME}_{VAR}` (e.g., `API_NEST_PORT`, `DBT_POSTGRES_HOST`)

## Authentication & Authorization

Apply guards per task specification:

```typescript
// @intent Protect endpoint — authenticated users only
@UseGuards(JwtAuthGuard)
@Get('profile')
getProfile(@Request() req) { ... }

// @intent Restrict to admin role
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
@Delete(':id')
deleteUser(@Param('id') id: string) { ... }

// @intent Public health check endpoint
@Get('health')
healthCheck() { ... }
```

| Auth Level | Decorator |
|-----------|-----------|
| `public` | None |
| `authenticated` | `@UseGuards(JwtAuthGuard)` |
| `admin` | `@UseGuards(JwtAuthGuard, RolesGuard)` + `@Roles('admin')` |
| `owner` | `@UseGuards(JwtAuthGuard, OwnerGuard)` |

## Dependency Injection

```typescript
// @intent Register providers and exports for cross-module access
@Module({
  imports: [TypeOrmModule.forFeature([HealthEntity])],
  controllers: [HealthController],
  providers: [HealthService],
  exports: [HealthService],  // Export for cross-module usage
})
export class HealthModule {}
```

**Rules:**
- Use `@Injectable()` on all services
- Cross-module access via exported **services only** (NOT repositories)
- No circular module imports
- Repositories stay within their domain module

## DTO Validation

```typescript
// @intent Validate health check configuration input
export class CreateHealthCheckDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsEnum(HealthCheckType)
  type: HealthCheckType;

  @IsNumber()
  @Min(1000)
  intervalMs: number;
}
```

**Rules:**
- DTOs in `dto/` within the module (not a global DTOs folder)
- Use `class-validator` decorators
- Use `class-transformer` for input transformation

## Error Handling

```typescript
// @intent Handle not-found case with proper HTTP exception
if (!entity) {
  throw new NotFoundException(`Health check ${id} not found`);
}

// @intent Handle validation failures
if (!isValid) {
  throw new BadRequestException('Invalid health check configuration');
}
```

**Use NestJS built-in exception classes:**
- `NotFoundException` (404)
- `BadRequestException` (400)
- `UnauthorizedException` (401)
- `ForbiddenException` (403)
- `ConflictException` (409)
- `InternalServerErrorException` (500)

## Structured Logging

```typescript
// @intent Log health check execution with structured context
private readonly logger = new Logger(HealthService.name);

this.logger.log('Health check executed', { checkName, status, durationMs });
this.logger.warn('Health check degraded', { checkName, errorCount });
this.logger.error('Health check failed', error.stack, { checkName });
```

**Rules:**
- Use NestJS `Logger` class (never `console.log` in production code)
- Include structured context objects
- Use appropriate log levels: `log`, `warn`, `error`, `debug`, `verbose`

## Database Patterns

- **Entities within module**: `entities/` inside the domain module (marketplace or local)
- **Migrations**: Both `up` and `down` scripts for schema changes
- **Parameterized queries**: Always use parameterized queries (prevent SQL injection)
- **Transactions**: Multi-entity writes wrapped in transactions

## OTEL Instrumentation

```typescript
// @intent Track health check action with UseCase metadata
const span = this.tracer.startSpan('health.check');
span.setAttributes({
  'usecase.name': 'HealthCheck',
  'usecase.action': 'execute',
});
```

## Testing Patterns

- Unit tests per service: Mock repositories and external dependencies
- Controller tests: Test endpoints with supertest
- DTO validation tests: Verify class-validator rules
- Test file location: `__tests__/` within the module

## Post-Task Quality Gate (IMPORTANT)

**After completing EACH task during `/code-it`, run these checks before moving to the next task:**

1. **Lint the changed module:** `npx eslint "src/modules/{module-name}/**/*.ts"` — fix any lint errors immediately
2. **Run the module's unit tests:** `npm test -- --testPathPattern=modules/{module-name}` — fix any test failures immediately
3. **If component-level files changed** (e.g., `app.module.ts`, `main.ts`): Run `npm run build` to verify compilation

**Why:** Catching lint errors, unused imports, and broken tests per-task is far cheaper than discovering them all at once during `/verify`. This reduces verification fix/retest cycles from 5-7 down to 0-2.

**Common issues to catch early:**
- Unused variables/imports after refactoring (`@typescript-eslint/no-unused-vars`)
- Wrong import style (`import * as X` vs `import X` — especially `supertest`)
- Missing mock updates when changing function signatures
- `require()` calls that should be ES imports (`@typescript-eslint/no-var-requires`)

