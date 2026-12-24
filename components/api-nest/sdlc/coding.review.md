# api-nest: Code Review Checklist

Review the implemented code for NestJS backend API compliance: module boundaries, ConfigService usage, auth guards, dependency injection, error handling, OTEL instrumentation, and structured logging.

**This review only fires when `api-nest` is in `components_affected`.**

**This review prompt is self-contained.** All rules and checklists are embedded here — do not reference external files.

---
## Module Ownership (CRITICAL)

Place new code/concepts **only** in the module that owns them. Prefer the matching installed or planned-for-install `tm-*` module. Do **not** alter unrelated modules (e.g. no online-user-count UI in `tm-user` / auth). If none owns it, create a **project-level (non-`tm-*`) module** and declare ownership + in/out-of-scope for future work.

- [ ] Code/concepts in the owning module (or new project-level module with declared scope)
- [ ] Unrelated modules untouched
- [ ] New modules document ownership / responsibilities

**CRITICAL if:** wrong-module placement; new module missing ownership declaration.

---

## Module Boundaries (MOST CRITICAL)

NestJS code MUST respect module boundaries and naming conventions.

### Checks

- [ ] **Business logic in modules**: All business use case code is under `src/modules/` — marketplace (`tm-{name}/`) or local (`{name}/`)
- [ ] **`tm-*` prefix only for marketplace**: Local modules do NOT use the `tm-*` prefix
- [ ] **Entities within module**: Entity files are in `entities/` inside their domain module (NOT in `src/entities/`)
- [ ] **DTOs within module**: DTO files are in `dto/` inside their module (NOT in a global DTOs folder)
- [ ] **No cross-module repository injection**: Modules don't inject repositories from other modules
- [ ] **Cross-module via services**: Cross-module dependencies use exported services only
- [ ] **Module registration**: New modules registered in `app.module.ts` imports

**Flag as CRITICAL if:**
- Entities placed in `src/entities/` instead of module's `entities/`
- Cross-module repository injection detected
- Local module uses `tm-*` prefix incorrectly
- Business logic code outside `src/modules/`

**Flag as IMPORTANT if:**
- DTOs in global folder instead of module
- Module not registered in `app.module.ts`

---

## ConfigService Usage (CRITICAL)

**ALL configuration access MUST use ConfigService — NEVER `process.env`.**

### Checks

- [ ] **No `process.env`**: Zero occurrences of `process.env` in new code
- [ ] **ConfigService injected**: Services that read config inject `ConfigService`
- [ ] **Key naming convention**: Config keys follow `{TYPE}_{NAME}_{VAR}` format
- [ ] **Secrets separate**: No secret values in config (secrets via `thonnas-secrets.json`)

**Flag as CRITICAL if:**
- Any `process.env` usage in new code
- Hardcoded configuration values (URLs, ports, credentials)

**Flag as IMPORTANT if:**
- Config key naming doesn't follow convention
- ConfigService not injected where config is read

---

## Authentication & Authorization (CRITICAL)

Every endpoint MUST have the correct auth level applied.

### Auth Level Reference

| Level | Guard | Usage |
|-------|-------|-------|
| `public` | None | Health, login, registration |
| `authenticated` | `@UseGuards(JwtAuthGuard)` | Any logged-in user |
| `admin` | `@UseGuards(JwtAuthGuard, RolesGuard)` + `@Roles('admin')` | Admin only |
| `owner` | `@UseGuards(JwtAuthGuard, OwnerGuard)` | Resource owner |

### Checks

- [ ] **Guards applied per task spec**: Auth level from task matches actual guard decorators
- [ ] **No unguarded endpoints**: Non-public endpoints have `JwtAuthGuard`
- [ ] **Password hashing**: Any password handling uses bcrypt (never plain text)
- [ ] **Roles specified**: Admin endpoints have `@Roles()` decorator

**Flag as CRITICAL if:**
- Endpoint meant to be authenticated has no guard
- Password stored or compared without hashing
- Admin endpoint missing role guard

**Flag as IMPORTANT if:**
- Auth level seems incorrect for the operation type
- Role guard applied but `@Roles()` decorator missing

---

## Error Handling (IMPORTANT)

### NestJS Exception Classes

| Exception | Code | Usage |
|-----------|------|-------|
| `NotFoundException` | 404 | Entity not found |
| `BadRequestException` | 400 | Invalid input |
| `UnauthorizedException` | 401 | Auth failure |
| `ForbiddenException` | 403 | Insufficient permissions |
| `ConflictException` | 409 | Duplicate resource |

### Checks

- [ ] **NestJS exceptions used**: Standard NestJS exception classes (not generic `Error` or `HttpException`)
- [ ] **Meaningful messages**: Exception messages describe the error clearly
- [ ] **No silent failures**: Errors are not caught and silently ignored
- [ ] **No exposed internals**: Error responses don't leak stack traces or internal details

**Flag as IMPORTANT if:**
- Generic `Error` thrown instead of NestJS exception class
- Errors silently caught without logging or re-throwing

---

## OTEL Instrumentation (IMPORTANT)

### Checks

- [ ] **Spans on service methods**: Methods handling UseCase actions have OTEL spans
- [ ] **UseCase attributes**: Spans include `usecase.uuid`, `usecase.name`, `usecase.version`, `usecase.action`
- [ ] **Span naming**: Follows `{module}.{action}` convention

**Flag as IMPORTANT if:**
- UseCase-handling service method has no OTEL span
- Span missing required UseCase attributes

---

## Structured Logging (IMPORTANT)

### Checks

- [ ] **NestJS Logger used**: `Logger` class (not `console.log`)
- [ ] **Structured context**: Log calls include context objects (not string concatenation)
- [ ] **Appropriate levels**: `log` for normal, `warn` for degraded, `error` for failures
- [ ] **No `console.log`**: Zero occurrences of `console.log`, `console.error` in production code

**Flag as IMPORTANT if:**
- `console.log` used instead of NestJS Logger
- Logs missing structured context

**Flag as NICE-TO-HAVE if:**
- Log level seems incorrect for the situation

---

## Dependency Injection (NICE-TO-HAVE)

### Checks

- [ ] **`@Injectable()` on services**: All service classes decorated
- [ ] **Interface-based DI**: Cross-module dependencies use interfaces
- [ ] **No circular modules**: Module import chain is acyclic
- [ ] **Proper module exports**: Services used cross-module are in module's `exports`

**Flag as NICE-TO-HAVE if:**
- Missing `@Injectable()` decorator
- Direct concrete type import across modules

---

## Findings Format

Report each finding as:

```markdown
### F-{number}: {Title}

**Severity:** CRITICAL | IMPORTANT | NICE-TO-HAVE
**File:** {path/to/file}
**Task:** {T-N.X}
**Description:** {what's wrong or missing}
**Recommendation:** {specific action to fix it}
```

