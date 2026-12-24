# Module Wiring Guide for api-nest

This guide helps the AI understand how to wire Thonnas modules into the api-nest component.

## Component Information

- **Component**: api-nest
- **Framework**: NestJS
- **Language**: TypeScript
- **Wiring File**: `src/app.module.ts`
- **Module Path**: `src/modules/`

---

## Thonnas contract wiring (`src/common/thonnas/`)

Feature modules (`tm-*`) and **portable Thonnas contracts** are wired on **two layers**. AI installers must keep both straight.

### Layer A — `src/app.module.ts` (`tm-*` Nest modules)

Register concrete Nest modules here when the app needs their **controllers, persistence, transport clients, or global side effects** — same as always.

Pattern: import + add to `imports: []` (see sections below).

**Important:** Registering a feature module in `app.module.ts` does **not** by itself bind a contract token. Contract tokens are bound in **Layer B**.

### Layer B — `common/thonnas/{subject}/` (noop · impl · contract module)

Component-owned scaffolding (ships with the repo; not a marketplace `tm-*` folder):

| File | Role |
|------|------|
| `thonnas-{subject}.noop.ts` | Stable **NOOP** imports/providers (`*_…_NOOP`) — **not** an installer patch target. |
| `thonnas-{subject}.impl.ts` | Default **`undefined`** `*_MODULE_IMPORTS_IMPL` / `*_PROVIDERS_IMPL` so the contract module falls back to noop. |
| `thonnas-{subject}.module.ts` | `@Global()` module: `resolved = IMPL ?? NOOP`; **`@Module({ imports/providers/exports })` block stays fixed.** |

**Preferred installer change:** In `thonnas-{subject}.module.ts`, change **only** the **import path** for the IMPL symbols from `./thonnas-{subject}.impl` to the vendor **`*.wiring.*`** module (below). Same exported names; no edits to the spread/`??` logic.

### Vendor `*.wiring.*` modules (strategy implementations)

Files whose names include **`.wiring.`** are the usual **installer-owned** wiring: they tie a Thonnas strategy to Nest `imports` + `providers` for the contract token.

They **must** export (for use as IMPL import target):

- `THONNAS_{SUBJECT}_MODULE_IMPORTS_IMPL`
- `THONNAS_{SUBJECT}_PROVIDERS_IMPL`

Often implemented as aliases of internal `THONNAS_*_MODULE_IMPORTS` / `THONNAS_*_PROVIDERS` constants in the same file.

### Reference table (this component)

| Subject | Contract token | Example strategy | Example `*.wiring.*` file |
|---------|----------------|------------------|---------------------------|
| logger | `THONNAS_CONTRACTS_LOGGER_IMPL` | `observe.logging.structured` | `src/common/thonnas/logger/thonnas-logger.wiring.nest.ts` |

Other contract subjects (metrics, events, email, etc.) ship with noop adapters in this bare component; installable
feature modules contribute their own `*.wiring.*` files with the **same IMPL export names** when added.

Strategy JSON lives under `components/architecture-thonnas/spec/strategies/`.

### Checklist for AI installers

1. Add or update **`*.wiring.{vendor}.ts`** next to the implementation (exports `*_IMPL` as above).
2. Point **`thonnas-{subject}.module.ts`** IMPL import at that file **or** keep `./thonnas-{subject}.impl` and re-export from `impl` (alternate).
3. Ensure **`app.module.ts`** still imports any feature modules required for transport, DB entities, and HTTP — independent of contract binding.

See also **`docs/module-pattern-rules.md`** → *Thonnas portable contracts*.

---

## Module Wiring Pattern

### 1. Import Statement

Add import at the top of the file:

```typescript
import { {ModuleName}Module } from './modules/{module-folder}/{module-name}.module';
```

**Pattern Rules**:
- Module folder name uses `tm-` prefix (e.g., `tm-health`, `tm-auth`)
- Module class name removes `tm-` and capitalizes (e.g., `HealthModule`, `AuthModule`)
- Import path is relative to `src/app.module.ts`

**Examples**:
```typescript
// For tm-health module
import { HealthModule } from './modules/tm-health/health.module';

// For tm-auth module
import { AuthModule } from './modules/tm-auth/auth.module';

// For tm-example module
import { ExampleModule } from './modules/tm-example/example.module';
```

### 2. Module Registration

Add module to the `imports` array in the `@Module()` decorator:

```typescript
@Module({
  imports: [
    // ... other imports
    {ModuleName}Module,
  ],
  controllers: [],
  providers: [],
})
export class AppModule {}
```

**Pattern Rules**:
- Add at the end of the imports array
- Use the imported module class name
- No additional configuration needed (module self-configures)

**Examples**:
```typescript
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [appConfig],
    }),
    MikroOrmModule.forRoot(),
    HealthModule,  // <-- Module added here
  ],
  controllers: [],
  providers: [],
})
export class AppModule {}
```

## Complete Example

### Before (without tm-health):
```typescript
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { appConfig } from './config/app.config';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [appConfig],
    }),
    MikroOrmModule.forRoot(),
  ],
  controllers: [],
  providers: [],
})
export class AppModule {}
```

### After (with tm-health):
```typescript
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { appConfig } from './config/app.config';
import { HealthModule } from './modules/tm-health/health.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [appConfig],
    }),
    MikroOrmModule.forRoot(),
    HealthModule,
  ],
  controllers: [],
  providers: [],
})
export class AppModule {}
```

## Edge Cases

### Dynamic Modules

Some modules use `.forRoot()` or `.forRootAsync()` patterns:

```typescript
// Simple static module
HealthModule,

// Dynamic module with configuration
ExampleModule.forRootAsync({
  useFactory: (config: ConfigService) => ({
    apiKey: config.get('EXAMPLE_API_KEY'),
  }),
  inject: [ConfigService],
}),
```

### Module Dependencies

Some modules depend on other modules being registered first:

```typescript
imports: [
  ConfigModule.forRoot(),    // Must be first
  MikroOrmModule.forRoot(),  // Database before modules that use it
  AuthModule,                // Auth before modules that use guards
  ExampleModule,             // Example module depends on Auth
]
```

## Common Mistakes to Avoid

1. **Wrong import path**: Ensure path is relative to `app.module.ts`
   - ❌ `'./tm-health/health.module'`
   - ✅ `'./modules/tm-health/health.module'`

2. **Wrong module name**: Remember to remove `tm-` prefix and capitalize
   - ❌ `TmHealthModule`
   - ✅ `HealthModule`

3. **Forgot import statement**: Must import before using in decorator
   - ❌ `imports: [HealthModule]` without import statement
   - ✅ Import at top, then use in decorator

4. **Wrong decorator**: Module should be in `imports`, not `providers` or `controllers`
   - ❌ `providers: [HealthModule]`
   - ✅ `imports: [HealthModule]`

## Validation

After wiring a module, verify:

1. ✅ No TypeScript compilation errors
2. ✅ Application starts without errors
3. ✅ Module routes are accessible (check with `GET /health` for health module)
4. ✅ Module services are injectable in other modules
5. ✅ Run `npm test` to ensure tests pass

---

## Wiring Examples

These examples show how to ADD a module to this component. Used by AI for module installation.

### Basic Module

#### Input
```typescript
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

@Module({
  imports: [
    ConfigModule,
  ],
})
export class AppModule {}
```

#### Output
```typescript
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ExampleModule } from './modules/tm-example/example.module';

@Module({
  imports: [
    ConfigModule,
    ExampleModule,
  ],
})
export class AppModule {}
```

#### Symbols
- ExampleModule
- /tm-example/
- example.module

#### What Changed
Added 2 lines: import statement and module registration in imports array

---

## Unwiring Examples

These examples show how to REMOVE a module from this component. Used by AI for module package creation.

### Basic Module

#### Input
```typescript
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ExampleModule } from './modules/tm-example/example.module';

@Module({
  imports: [
    ConfigModule,
    ExampleModule,
  ],
})
export class AppModule {}
```

#### Output
```typescript
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

@Module({
  imports: [
    ConfigModule,
  ],
})
export class AppModule {}
```

#### Symbols
- ExampleModule
- /tm-example/
- example.module

#### What Changed
Removed 2 lines: import statement and module registration from imports array

---

*This guide is used by the Thonnas CLI for AI-assisted module wiring operations.*

**Last updated:** 2026-04-30

