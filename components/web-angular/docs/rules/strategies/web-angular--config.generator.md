# Strategy Implementation: config.generator

**Component/Module:** web-angular  
**Strategy:** `config.generator`  
**Category:** config  
**Purpose:** Automatic code generation from thonnas-config.json for type-safe module configurations

---

## Overview

The config generator (`scripts/generate-module-configs.js`) dynamically discovers all `thonnas-config.json` files in `src/app/modules/` and generates TypeScript code that reads environment variables at build time.

**Key Feature:** No hardcoded module imports outside module paths. Modules are discovered automatically.

---

## Generator Flow

```
┌─────────────────────────────────────────────────────────────┐
│  npm run config:generate                                    │
└─────────────────────────────┬───────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│  Scan src/app/modules/*/thonnas-config.json                 │
└─────────────────────────────┬───────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│  Extract: exports, internal, config.default                 │
└─────────────────────────────┬───────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│  Generate:                                                  │
│  • module-configs.ts (readEnv calls)                        │
│  • module-configs.types.ts (TypeScript interfaces)          │
└─────────────────────────────────────────────────────────────┘
```

---

## Usage

### Run Generator

```bash
npm run config:generate
```

The generator runs automatically before `start`, `build`, `test` via npm scripts.

### Module Name Mapping

| Module Folder | Config Key |
|---------------|------------|
| `tm-auth` | `auth` |
| `tm-orders` | `orders` |
| `tm-live-feed` | `liveFeed` |

The `tm-` prefix is stripped and result is camelCased.

---

## Generated Output

### module-configs.ts

```typescript
function readEnv(name: string, fallback: string): string {
  const value = env[name];
  return value !== undefined && value !== '' ? value : fallback;
}

const authConfig = {
  auth: {
    apiBaseUrl: readEnv('TM_AUTH_API_EXTERNAL_URL', ''),
    apiTimeout: 30,
  },
};

export const moduleConfigs = {
  ...authConfig,
} as const;
```

### module-configs.types.ts

```typescript
export interface AuthModuleConfig {
  auth: {
    apiBaseUrl: string;
    apiTimeout: number;
  };
}
```

---

## Best Practices

- ✅ **Don't edit generated files** - Modify `thonnas-config.json` instead
- ✅ **Run generator after changes** - Or rely on npm scripts
- ✅ **Commit generated files** - CI builds use them directly
- ✅ **Use meaningful paths** - Map env vars to logical config hierarchy

---

## Related Strategies

- [config.env](./web-angular--config.env.md) - Environment configuration
- [config.infra](./web-angular--config.infra.md) - Infrastructure endpoints
- [config.thonnas-config](../../../../architecture-thonnas/docs/rules/strategies/config.thonnas-config.md) - Shared strategy

---

