# api-nest: Architecture Review Checklist

Review the `feature.design.md` for NestJS backend API architecture compliance.

**This review only fires when `api-nest` is in `components_affected`.**

---
## Module Ownership (CRITICAL)

Place new code/concepts **only** in the module that owns them. Prefer the matching installed or planned-for-install `tm-*` module. Do **not** alter unrelated modules (e.g. no online-user-count UI in `tm-user` / auth). If none owns it, create a **project-level (non-`tm-*`) module** and declare ownership + in/out-of-scope for future work.

- [ ] Code/concepts in the owning module (or new project-level module with declared scope)
- [ ] Unrelated modules untouched
- [ ] New modules document ownership / responsibilities

**CRITICAL if:** wrong-module placement; new module missing ownership declaration.

---

## Module & Component Architecture (CRITICAL)

### Module Placement

Business logic MUST live in modules. Marketplace modules use `tm-*` prefix, local modules have no prefix.

- [ ] Marketplace modules follow `api-nest/src/modules/tm-{name}/` structure
- [ ] Local modules follow `api-nest/src/modules/{name}/` structure
- [ ] `tm-*` prefix used ONLY for modules from the Thonnas marketplace — local modules must NOT use it
- [ ] Each module has: module.ts, controller.ts, service.ts (minimum)
- [ ] Repository → Service → Handler data flow pattern respected
- [ ] Entities defined within their domain module (NOT in `src/entities/`)
- [ ] DTOs defined for all request/response bodies

### Component-Level Architecture

Component-level design (startup, config, lifecycle) lives outside modules.

- [ ] Application bootstrap, root module, and shared utilities are separate from business modules
- [ ] If a new component is introduced, scaffolding is planned (`thonnas-package.json`, Dockerfile, docker-compose entry)

**Flag as CRITICAL if:**
- Module structure violates NestJS conventions
- Entities placed outside domain module
- Direct repository access from controllers (bypassing service layer)
- Local module incorrectly uses `tm-*` prefix
- Business logic placed at component level instead of in a module

## Cross-Module Access (CRITICAL)

- [ ] Cross-module access via exported services only (not repositories)
- [ ] No direct imports of entities from other modules
- [ ] Module dependencies declared in `@Module({ imports: [...] })`
- [ ] Circular module dependencies avoided

**Flag as CRITICAL if:**
- Repository injection across module boundaries
- Direct entity imports from other modules
- Circular module imports

## Configuration (CRITICAL)

- [ ] `ConfigService` used for all configuration (NEVER `process.env` directly)
- [ ] Configuration keys follow `{TYPE}_{NAME}_{VAR}` naming convention
- [ ] Secrets handled via `thonnas-secrets.json`, not config
- [ ] Environment-specific defaults documented

**Flag as CRITICAL if:**
- `process.env` used directly
- Hardcoded configuration values
- Secrets in configuration files

## Authentication & Authorization (CRITICAL)

- [ ] Auth level specified for every endpoint (public/authenticated/admin/owner)
- [ ] `@UseGuards(JwtAuthGuard)` applied to protected routes
- [ ] Role-based access uses `RolesGuard` where needed
- [ ] Owner-only access uses `OwnerGuard`
- [ ] Passwords hashed with bcrypt (never stored plain)

**Flag as CRITICAL if:**
- Auth level not specified for user-facing endpoints
- Protected routes missing guards
- Plain text password storage

## API Design (IMPORTANT)

- [ ] RESTful resource naming (nouns, not verbs)
- [ ] Standard HTTP methods used correctly
- [ ] Pagination for collection endpoints
- [ ] Consistent error response format
- [ ] OpenAPI/Swagger annotations planned

**Flag as IMPORTANT if:**
- Non-RESTful endpoint naming
- No pagination for list endpoints
- Inconsistent error format

## Database & Data (IMPORTANT)

- [ ] Entity relationships documented (OneToMany, ManyToOne, etc.)
- [ ] Indexes on foreign keys and query columns
- [ ] Migration scripts planned (up + down)
- [ ] Transaction boundaries identified for multi-entity operations
- [ ] Parameterized queries used (no SQL injection risk)

**Flag as IMPORTANT if:**
- Missing migration plan
- No index strategy
- Transaction boundaries unclear

## Observability (IMPORTANT)

- [ ] Structured logging with NestJS Logger
- [ ] OTEL instrumentation planned
- [ ] UseCase annotations (`@usecase`, `@action`) on service methods
- [ ] Health check endpoint available
- [ ] Error tracking integrated

**Flag as IMPORTANT if:**
- No observability plan
- Missing UseCase traceability

---

## Findings Format

Report each finding as:

```markdown
### F-{number}: {Title}

**Severity:** CRITICAL | IMPORTANT | NICE-TO-HAVE
**Section:** {which design doc section}
**Description:** {what's wrong or missing}
**Recommendation:** {specific action to fix it}
```

