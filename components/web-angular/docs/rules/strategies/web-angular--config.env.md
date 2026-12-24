# Strategy Implementation: config.env

**Component/Module:** web-angular  
**Strategy:** `config.env`  
**Category:** config  
**Purpose:** Environment variable based configuration using thonnas-config system

---

## Shared Strategy Reference

This strategy implements the cross-component **thonnas-config** system. For full documentation on:
- `thonnas-config.json` / `thonnas-secrets.json` structure
- imports, exports, internal classifications
- `cloneTo` and `cloneFrom` features
- Provider types and resolution

**Note:** Client-side code intentionally does NOT support adding values from `thonnas-secrets.json` into generated configs. Secrets should never be embedded in browser-delivered code. Any values needed by the client must be public configs.

**See:** [config.thonnas-config](../../../../architecture-thonnas/docs/rules/strategies/config.thonnas-config.md)

---

## web-angular Specific Implementation

### Configuration Flow

```
1. thonnas-config.json (per module)
   ↓ scanned by
2. scripts/generate-module-configs.js
   ↓ generates
3. src/environments/module-configs.ts (reads from process.env)
   ↓ imported by
4. environment.defaults.ts → environment.{env}.ts
   ↓ used by
5. ConfigService (Angular DI)
```

### Module Config Location

```
src/app/modules/tm-my-module/
├── thonnas-config.json      # Config imports/exports
├── thonnas-secrets.json     # Secret imports (optional)
└── thonnas-infra.json       # URL derivations (optional)
```

### Example Module Config

```json
// src/app/modules/tm-auth/thonnas-config.json
{
  "config": {
    "default": {
      "clientId": "thonnas-web-client",
      "apiTimeout": 30
    }
  },
  "imports": [
    {
      "name": "TM_AUTH_API_EXTERNAL_URL",
      "provider": { "type": "api", "module": "tm-auth" },
      "path": "apiBaseUrl",
      "description": "Auth API URL."
    }
  ],
  "exports": []
}
```

### Accessing Config in Angular

```typescript
import { ConfigService } from '../../common/services/config.service';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private config = inject(ConfigService);

  getApiUrl(): string {
    return this.config.config.auth.apiBaseUrl;
  }
}
```

---

## Generator Script

Run after modifying `thonnas-config.json`:

```bash
npm run config:generate
```

This updates `src/environments/module-configs.ts` with env var readers.

**See:** [config.generator](./web-angular--config.generator.md) for generator details.

---

## Related Strategies

- [config.generator](./web-angular--config.generator.md) - Module config code generator
- [config.infra](./web-angular--config.infra.md) - Infrastructure endpoints
- [config.thonnas-config](../../../../architecture-thonnas/docs/rules/strategies/config.thonnas-config.md) - Shared strategy

---

