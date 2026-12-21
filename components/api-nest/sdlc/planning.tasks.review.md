# api-nest: Task Review Checklist

Review the task file for NestJS backend API compliance: module boundaries, file paths, auth specification, configuration patterns, and dependency injection.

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

## Module Boundaries (CRITICAL)

Tasks MUST respect NestJS module boundaries. Business use cases go in modules (marketplace `tm-*` or local), component-level work stays outside modules.

### Checks

- [ ] **Business use case paths under `src/modules/`**: Marketplace modules under `src/modules/tm-{name}/`, local modules under `src/modules/{name}/`
- [ ] **`tm-*` prefix only for marketplace modules**: Local modules must NOT use the `tm-*` prefix
- [ ] **Component-level tasks outside modules**: Application shell tasks (startup, config, lifecycle, framework setup, new component scaffolding) are at the component level, not forced into a module
- [ ] **No cross-module repository injection**: Tasks don't inject repositories from other modules
- [ ] **Cross-module access via services only**: Cross-module dependencies use exported services, not direct entity/repository imports
- [ ] **No entities in `src/entities/`**: Entity definitions are within their domain module's `entities/` folder (marketplace or local)
- [ ] **DTOs within module**: DTO files are within the module, not in a global DTOs folder

**Flag as CRITICAL if:**
- Business use case task places code outside `src/modules/`
- A local module incorrectly uses the `tm-*` prefix
- Tasks propose repository injection across module boundaries
- Tasks place entities in `src/entities/` instead of the domain module

**Flag as IMPORTANT if:**
- Tasks place DTOs in a global folder instead of within the module
- Cross-module dependencies are unclear

---

## Authentication & Authorization (CRITICAL)

Every endpoint task MUST specify its auth requirement.

### Auth Levels

| Level | Guard | Usage |
|-------|-------|-------|
| `public` | None | Health checks, login, registration |
| `authenticated` | `@UseGuards(JwtAuthGuard)` | Any logged-in user |
| `admin` | `@UseGuards(JwtAuthGuard, RolesGuard)` | Admin-only operations |
| `owner` | `@UseGuards(JwtAuthGuard, OwnerGuard)` | Resource owner only |

### Checks

- [ ] **Auth level specified**: Every controller/endpoint task specifies which auth level applies
- [ ] **Guards specified**: Tasks mention which guard decorators to use
- [ ] **Protected routes guarded**: Non-public endpoints have JwtAuthGuard
- [ ] **Password handling**: Any task involving passwords specifies bcrypt hashing

**Flag as CRITICAL if:**
- Endpoint tasks don't specify auth level
- Protected routes missing guard specification
- Password tasks don't mention hashing

**Flag as IMPORTANT if:**
- Auth level seems incorrect for the operation type

---

## Configuration (CRITICAL)

All configuration access MUST use ConfigService.

### Checks

- [ ] **ConfigService specified**: Tasks that read configuration specify `ConfigService` usage
- [ ] **No `process.env`**: No task references `process.env` directly
- [ ] **Key naming**: Config keys follow `{TYPE}_{NAME}_{VAR}` convention
- [ ] **Secrets separate**: Secret values referenced via `thonnas-secrets.json`, not config

**Flag as CRITICAL if:**
- Any task uses `process.env` directly
- Hardcoded configuration values in tasks

**Flag as IMPORTANT if:**
- Config key naming doesn't follow convention

---

## Dependency Injection (IMPORTANT)

Tasks MUST follow NestJS dependency injection patterns.

### Checks

- [ ] **`@Injectable()` specified**: Service tasks use the Injectable decorator
- [ ] **Module registration**: New providers are registered in their module's `@Module()` decorator
- [ ] **Interface-based injection**: Cross-module dependencies use interfaces, not concrete types
- [ ] **No circular modules**: Module import chain is acyclic

**Flag as IMPORTANT if:**
- Tasks don't mention module registration for new providers
- Direct concrete type injection across modules

**Flag as NICE-TO-HAVE if:**
- Missing `@Injectable()` mention (usually implied)

---

## Database Tasks (IMPORTANT)

Database-related tasks must follow data layer conventions.

### Checks

- [ ] **Migrations planned**: Schema changes have corresponding migration tasks (up + down)
- [ ] **Indexes specified**: Foreign keys and frequently queried columns have index tasks
- [ ] **Transactions specified**: Multi-entity write operations specify transaction boundaries
- [ ] **Parameterized queries**: All queries use parameterized queries (no SQL injection risk)

**Flag as IMPORTANT if:**
- Schema changes lack migration tasks
- No index strategy for new tables
- Multi-entity operations lack transaction specification

---

## Testing Tasks (IMPORTANT)

- [ ] **Service tests**: Every new service has a corresponding test task
- [ ] **Controller tests**: Endpoint tests with supertest or test client
- [ ] **DTO validation tests**: Input validation rules tested
- [ ] **Mock strategy clear**: Tasks specify what to mock (repositories, external services)

**Flag as IMPORTANT if:**
- New services lack test tasks
- No controller-level tests for new endpoints

---

## Observability Tasks (NICE-TO-HAVE)

- [ ] **Structured logging**: NestJS Logger with appropriate levels
- [ ] **OTEL spans**: Service methods handling UseCase actions have span tasks
- [ ] **Health checks**: Health check endpoint task if new service dependency

**Flag as NICE-TO-HAVE if:**
- Missing observability considerations for new services

---

## Findings Format

Report each finding as:

```markdown
### F-{number}: {Title}

**Severity:** CRITICAL | IMPORTANT | NICE-TO-HAVE
**Task:** {T-N.X}
**Description:** {what's wrong or missing}
**Recommendation:** {specific action to fix it}
```

