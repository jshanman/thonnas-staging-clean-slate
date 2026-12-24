# Module Wiring Guide for api-medusa

This guide helps the AI understand how to wire Thonnas modules into the api-medusa component.

## Component Information

- **Component**: api-medusa
- **Framework**: Medusa v2 (`@medusajs/framework`)
- **Language**: TypeScript
- **Wiring File**: `medusa-config.ts`
- **Module Path**: `src/modules/`

## Module Wiring Pattern

Medusa v2 registers custom modules via the `modules` array passed to `defineConfig()` in `medusa-config.ts`. Each entry resolves to a module folder under `src/modules/`.

### 1. Module Registration

Add the module to the `modules` array in `defineConfig()`:

```typescript
module.exports = defineConfig({
  projectConfig: {
    // ...existing config
  },
  modules: [
    // ... other modules
    {
      resolve: './src/modules/tm-{module-name}',
    },
  ],
})
```

**Pattern Rules**:
- Module folder name uses the `tm-` prefix (e.g., `tm-loyalty`, `tm-reviews`)
- `resolve` is a relative path from `medusa-config.ts` to the module folder
- No import statement is required (Medusa resolves modules by path, not by class import)

### 2. Complete Example

**Before** (no `modules` array):
```typescript
module.exports = defineConfig({
  projectConfig: {
    redisUrl: resolveRedisUrl(),
    databaseUrl: process.env.DATABASE_URL,
    // ...
  },
})
```

**After** (with `tm-loyalty` wired):
```typescript
module.exports = defineConfig({
  projectConfig: {
    redisUrl: resolveRedisUrl(),
    databaseUrl: process.env.DATABASE_URL,
    // ...
  },
  modules: [
    {
      resolve: './src/modules/tm-loyalty',
    },
  ],
})
```

## Edge Cases

Modules that need options pass them alongside `resolve`:

```typescript
modules: [
  {
    resolve: './src/modules/tm-loyalty',
    options: {
      pointsPerDollar: 1,
    },
  },
],
```

## Common Mistakes to Avoid

1. **Wrong path**: `resolve` is relative to `medusa-config.ts`, not to `src/modules/`
   - ❌ `resolve: 'tm-loyalty'`
   - ✅ `resolve: './src/modules/tm-loyalty'`
2. **Missing `tm-` prefix**: module folder names use the `tm-` prefix for consistency with other Thonnas components, even though Medusa itself does not require it.

## Validation

After wiring a module, verify:

1. ✅ No TypeScript compilation errors
2. ✅ `medusa develop` (or the container) starts without errors
3. ✅ The module's admin/store routes are reachable, if it defines any

## Wiring Examples

### Basic Module

#### Input
```typescript
module.exports = defineConfig({
  projectConfig: { /* ... */ },
})
```

#### Output
```typescript
module.exports = defineConfig({
  projectConfig: { /* ... */ },
  modules: [
    { resolve: './src/modules/tm-example' },
  ],
})
```

#### Symbols
- `modules`
- `resolve`
- `tm-example`

#### What Changed
Added a `modules` array (if absent) with one entry resolving to the new module's folder.

## Unwiring Examples

### Basic Module

#### Input
```typescript
module.exports = defineConfig({
  projectConfig: { /* ... */ },
  modules: [
    { resolve: './src/modules/tm-example' },
  ],
})
```

#### Output
```typescript
module.exports = defineConfig({
  projectConfig: { /* ... */ },
})
```

#### Symbols
- `modules`
- `tm-example`

#### What Changed
Removed the module's entry from `modules` (and the whole array, if it was the only entry).

---

*This guide is used by the Thonnas CLI for AI-assisted module wiring operations.*

