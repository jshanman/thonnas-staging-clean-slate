# API (NestJS) Module Pattern Rules

## MANDATORY: Folder Structure

**ALL module code MUST be in `api/src/modules/{module-name}/`**

**Generic utilities ONLY in `api/src/common/`**

### ✅ CORRECT Structure

```
api/src/
├── modules/              # ALL module code
│   ├── auth/
│   └── example/
├── common/               # ONLY generic utilities
│   ├── decorators/       # Generic decorators only
│   ├── filters/          # Generic exception filters
│   ├── guards/           # Generic guards
│   └── pipes/            # Generic pipes
└── config/               # App configuration
```

### ❌ WRONG: Module code in common/

```typescript
// ❌ BAD: Module-specific interface in common/
api/src/common/interfaces/example.service.interface.ts

// ✅ GOOD: Module-specific interface in module
api/src/modules/tm-example/interfaces/example.service.interface.ts
```

---

## Module Structure Standards

Every module MUST follow this structure:

```
src/modules/{module-name}/
├── {module-name}.module.ts      # @Module decorator with imports/exports/providers
├── {module-name}.service.ts     # Business logic
├── {module-name}.controller.ts  # API endpoints
├── {entity}.entity.ts           # Database entity
├── dto/                         # Data transfer objects
│   ├── create-{entity}.dto.ts
│   ├── update-{entity}.dto.ts
│   └── {entity}-response.dto.ts
├── interfaces/                  # Module interfaces (if needed)
│   └── {module}.service.interface.ts
├── guards/                      # Access control
│   └── {module}-auth.guard.ts
├── strategies/                  # Auth strategies (if auth module)
│   └── {strategy}.strategy.ts
├── repositories/                # Data access (if needed)
│   └── {module}.repository.ts
├── events/                      # Domain events (if needed)
│   ├── {module}.events.ts
│   ├── {module}-event.publisher.ts
│   └── {module}-event.subscriber.ts
├── tests/                       # Module integration tests
│   └── {module}.integration.spec.ts
├── *.spec.ts                    # Co-located unit tests
└── index.ts                     # Public API exports
```

---

## Module Definition Pattern

### Required @Module Decorator

```typescript
// src/modules/tm-auth/auth.module.ts
import { Module } from '@nestjs/common';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { AccountEntity } from './account.entity';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { ExampleModule } from '../tm-example/example.module'; // Import other modules

@Module({
  imports: [
    MikroOrmModule.forFeature([AccountEntity]),  // Register entities
    ExampleModule,                               // Import dependencies
  ],
  providers: [
    AuthService,                        // Internal providers
    JwtAuthGuard,                       // Internal guards
  ],
  controllers: [AuthController],        // API endpoints
  exports: [
    AuthService,                        // Export to other modules
    JwtAuthGuard,                       // Export to other modules
  ],
})
export class AuthModule {}
```

### Module Public API (index.ts)

**ALWAYS create `index.ts` to export public API:**

```typescript
// src/modules/tm-auth/index.ts

// Services
export { AuthService } from './auth.service';

// Guards
export { JwtAuthGuard } from './guards/jwt-auth.guard';

// DTOs
export type { LoginDto, RegisterDto } from './dto';

// Entities (if needed by other modules)
export { AccountEntity } from './account.entity';

// Module
export { AuthModule } from './auth.module';
```

---

## Cross-Module Dependencies

### ✅ CORRECT: Import via module public API

```typescript
// In another module
import { AuthService, JwtAuthGuard } from '../tm-auth';

@Injectable()
export class ExampleService {
  constructor(
    private authService: AuthService,  // Use public API
  ) {}
}
```

### ❌ WRONG: Direct import from module internals

```typescript
// ❌ BAD: Importing from module internals
import { AuthService } from '../tm-auth/auth.service';
import { JwtAuthGuard } from '../tm-auth/guards/jwt-auth.guard';
```

### ✅ CORRECT: Module imports other module

```typescript
@Module({
  imports: [AuthModule],  // Import entire module
  providers: [ExampleService],
})
export class ExampleModule {}
```

---

## Common Folder Decision Tree

**Use this decision tree to determine if code belongs in `common/`:**

```
Is the code module-specific?
├─ YES → Place in modules/{module}/
└─ NO → Is it business logic or domain-specific?
    ├─ YES → Place in modules/{module}/ (even if used by multiple modules)
    └─ NO → Is it a generic utility with no domain knowledge?
        ├─ YES → Place in common/
        └─ NO → Place in modules/{module}/ and export via index.ts
```

### Examples

| Code | Location | Rationale |
|------|----------|-----------|
| `capitalize(str: string)` | `common/utils/string.ts` | Generic utility, no domain knowledge |
| `IExampleService` interface | `modules/tm-example/interfaces/` | Module-specific, even if used by other modules |
| `isValidEmail(email: string)` | `common/validators/email.ts` | Generic validation, no domain knowledge |
| Domain entity | `modules/tm-example/example.entity.ts` | Domain-specific, belongs in originating module |
| `GlobalExceptionFilter` | `common/filters/exception.filter.ts` | Generic cross-cutting concern |
| Domain calculation | `modules/tm-example/services/example.service.ts` | Business logic, even if simple |
| `JwtAuthGuard` | `modules/tm-auth/guards/jwt-auth.guard.ts` | Module-specific, even if used globally |

---

## Shared Types Across Modules

### Problem: Module A needs a type from Module B

**❌ BAD SOLUTION:** Put type in `common/interfaces/`

**✅ GOOD SOLUTION:** Module B exports the type, Module A imports Module B

```typescript
// modules/tm-example/index.ts (Module B)
export { ExampleService } from './services/example.service';
export type { ExampleModel, ExampleConfig } from './models/example.model';
export type { ExampleContext } from './dto/example-context.dto';

// modules/tm-auth/auth.service.ts (Module A)
import { ExampleService, ExampleContext } from '../tm-example';

@Injectable()
export class AuthService {
  constructor(
    @Inject('IExampleService')
    private example: ExampleService,
  ) {}

  async someMethod() {
    const context: ExampleContext = { actorId: '123' };
    await this.example.initialize(context);
  }
}
```

---

## Test Co-location

### ✅ CORRECT: Tests co-located with module

```
src/modules/tm-auth/
├── auth.service.ts
├── auth.service.spec.ts           # Unit test next to source
├── auth.controller.ts
├── auth.controller.spec.ts        # Unit test next to source
└── tests/
    └── auth.integration.spec.ts   # Integration test in tests/ subdirectory
```

### E2E Tests

E2E tests stay in `api/test/` directory:

```
api/test/
├── auth/
│   └── auth.e2e-spec.ts
└── example/
    └── example.e2e-spec.ts
```

---

## Creating a New Module Checklist

When creating a new module, follow these steps:

1. **Create module directory:** `src/modules/{module-name}/`

2. **Create module file:** `{module-name}.module.ts`
   - Add @Module decorator
   - Define imports, providers, controllers, exports

3. **Create service:** `{module-name}.service.ts`
   - Add @Injectable decorator
   - Implement business logic

4. **Create controller (if API endpoints):** `{module-name}.controller.ts`
   - Add @Controller decorator
   - Define routes

5. **Create entity (if database):** `{entity}.entity.ts`
   - Define database schema

6. **Create DTOs:** `dto/` subdirectory
   - Request/response DTOs with validation

7. **Create public API:** `index.ts`
   - Export public services, guards, DTOs, entities

8. **Import in app.module.ts:**
   ```typescript
   @Module({
     imports: [
       // ... other modules
       YourNewModule,
     ],
   })
   export class AppModule {}
   ```

9. **Write tests:**
   - Co-locate unit tests (*.spec.ts)
   - Integration tests in tests/ subdirectory
   - E2E tests in api/test/ if needed

---

## Common Mistakes to Avoid

### ❌ MISTAKE 1: Putting module types in common/

```typescript
// ❌ BAD
api/src/common/interfaces/example.interface.ts

// ✅ GOOD
api/src/modules/tm-example/interfaces/example.interface.ts
// Export via api/src/modules/tm-example/index.ts
```

### ❌ MISTAKE 2: Direct imports to module internals

```typescript
// ❌ BAD
import { AuthService } from '../tm-auth/auth.service';

// ✅ GOOD
import { AuthService } from '../tm-auth';
```

### ❌ MISTAKE 3: Business logic in common/

```typescript
// ❌ BAD: common/utils/example-helpers.ts
export function computeDomainValue(input: Date): number {
  // This is domain-specific logic, belongs in the originating module
}

// ✅ GOOD: modules/tm-example/services/example.service.ts
@Injectable()
export class ExampleService {
  computeDomainValue(input: Date): number {
    // Business logic in module
  }
}
```

### ❌ MISTAKE 4: Missing index.ts

Every module MUST have `index.ts` to export its public API.

### ❌ MISTAKE 5: Tests in wrong location

```typescript
// ❌ BAD: api/test/example/example.service.spec.ts (unit test in test/)

// ✅ GOOD: api/src/modules/tm-example/example.service.spec.ts (unit test co-located)
// ✅ GOOD: api/test/example/example.e2e-spec.ts (E2E test in test/)
```

---

## FAQ

### Q: Where do decorators go?

**A:** It depends:
- **Generic decorators** (e.g., `@CurrentActor`, `@ApiResponse`): `common/decorators/`
- **Module-specific decorators** (e.g., `@RequiresRole`): `modules/{module}/decorators/`

### Q: Where do guards go?

**A:** Same as decorators:
- **Generic guards** (e.g., `ThrottlerGuard`): `common/guards/`
- **Module-specific guards** (e.g., `JwtAuthGuard`): `modules/{module}/guards/`

### Q: Can I have nested modules?

**A:** No, keep modules flat:

```
✅ GOOD:
modules/
├── tm-auth/
├── tm-example/
└── tm-products/

❌ BAD:
modules/
└── tm-management/
    ├── tm-auth/
    └── tm-example/
```

### Q: What if a utility is used by multiple modules?

**A:** Ask yourself:
- Is it **truly generic** with **no domain knowledge**? → `common/`
- Is it **domain-specific** but used by multiple modules? → Keep in originating module, export via `index.ts`, other modules import it

**Example:**
```typescript
// ExampleContext is example-module-specific but used by other modules
// Keep in originating module, export via index.ts

// modules/tm-example/index.ts
export type { ExampleContext } from './dto/example-context.dto';

// modules/tm-auth/auth.service.ts
import { ExampleContext } from '../tm-example';
```

---

## Thonnas portable contracts (`src/common/thonnas/`)

**Exception:** `common/thonnas/` holds **contract DI scaffolding** for `@thonnas/contracts` (symbols, noop adapters, global contract Nest modules). It is **not** a place for feature/domain logic — that stays under `src/modules/tm-*/`.

### File naming (contract subject = metrics | events | logger | email | …)

| File | Purpose | Installer patch target? |
|------|---------|-------------------------|
| `thonnas-{subject}.noop.ts` | `*_MODULE_IMPORTS_NOOP`, `*_PROVIDERS_NOOP` (noop adapter + binding) | **No** — component baseline |
| `thonnas-{subject}.impl.ts` | `*_MODULE_IMPORTS_IMPL` / `*_PROVIDERS_IMPL` default `undefined` | **Rarely** (optional re-export hack); prefer path swap in module |
| `thonnas-{subject}.module.ts` | Resolves `IMPL ?? NOOP`; fixed `@Module({ … })` metadata | **Optional** — change **IMPL import path** only |
| `**/thonnas-{subject}.wiring.{vendor}.ts` | Real strategy implementation (imports + providers for token) | **Yes** — added or supplied by module install (name contains **`.wiring.`**) |

Vendor wiring files live **next to the implementing code** (e.g. inside an installable feature module folder) or beside shared adapters (`common/thonnas/logger/thonnas-logger.wiring.nest.ts`). They must export the same `*_IMPL` symbol names the contract module expects.

See **`docs/module-wiring-guide.md`** → *Thonnas contract wiring* for installer steps and `app.module.ts` interaction.

---

## Summary

1. ✅ ALL module code in `modules/{module}/`
2. ✅ ONLY generic utilities in `common/` (**plus** `common/thonnas/` contract scaffolding per section above)
3. ✅ Module has `@Module` decorator with imports/exports/providers
4. ✅ Module has `index.ts` exporting public API
5. ✅ Cross-module imports use public API
6. ✅ Tests co-located with modules
7. ✅ Follow decision tree for common/ vs modules/
8. ❌ NO module-specific code in `common/` **except** `common/thonnas/` contract scaffolding (see section above)
9. ❌ NO direct imports to module internals
10. ❌ NO business logic in common/

---

**Last Updated:** 2026-04-30  
**Status:** Active

