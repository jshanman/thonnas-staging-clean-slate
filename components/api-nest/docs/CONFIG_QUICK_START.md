# Configuration Quick Start Guide

## For Module Developers

### Creating Configuration for Your Module

**Step 1:** Create `module.config.json` in your module directory

```bash
# Example: src/modules/payments/module.config.json
{
  "apiKey": "test-key",
  "webhookSecret": "test-secret",
  "currency": "usd",
  "timeout": 5000
}
```

**Step 2:** Add ENV variable mappings (optional but recommended)

Edit `config/custom-environment-variables.json`:
```json
{
  "payments": {
    "apiKey": "PAYMENTS_API_KEY",
    "webhookSecret": "PAYMENTS_WEBHOOK_SECRET"
  }
}
```

**Step 3:** Regenerate config

```bash
npm run config:aggregate
# Or just restart the server (runs automatically)
```

**Step 4:** Access in your code

```typescript
import { ThonnasConfigService } from '@/common/thonnas/config';

@Injectable()
export class PaymentsService {
  constructor(private readonly configService: ThonnasConfigService) {}

  getApiKey(): string {
    return this.configService.get<string>('payments.apiKey');
  }

  // Or load entire module config once
  private readonly paymentsConfig = this.configService.get<PaymentsConfig>('payments');
}
```

## For Users

### Running with Custom Config

```bash
# Development (uses defaults from module.config.json)
npm start

# Production (override with ENV variables)
JWT_SECRET=my-secret \
MONGO_URI=mongodb://prod:27017 \
npm start

# With .env file
cp ENV.local.example ENV.local
# Edit ENV.local
npm start
```

### Checking Current Config

```bash
# Regenerate and view merged config
npm run config:aggregate
cat config/default.json
```

## Common Patterns

### 1. Direct Access (Simplest)
```typescript
// Access config directly via dot-notation
const port = this.configService.get<number>('runtime.port');
const jwtSecret = this.configService.get<string>('auth.jwt.secret');
const emailFrom = this.configService.get<string>('email.from');
```

### 2. Type-Safe Access with get<T>()
```typescript
// Use when you need defaults or optional keys
const timeout = this.configService.get<number>('api.timeout', 5000);
const secret = this.configService.get<string>('auth.jwt.secret');
```

### 3. Type-Safe Module Config
```typescript
interface AuthConfig {
  jwt: { secret: string; expiresIn: string };
  bcrypt: { saltRounds: number };
}

const config = this.configService.get<AuthConfig>('auth');
const secret = config.jwt.secret; // ✅ Type-safe!
```

### 4. Validation at Startup
```typescript
onModuleInit() {
  const env = this.configService.get<string>('runtime.environment');
  if (env === 'production') {
    const secret = this.configService.get<string>('auth.jwt.secret');
    if (secret.includes('default')) {
      throw new Error('JWT_SECRET must be set in production');
    }
  }
}
```

## Testing

```typescript
const mockConfigService = {
  get: jest.fn((key: string) => {
    if (key === 'auth') {
      return { jwt: { secret: 'unit-test-secret', expiresIn: '1h' } };
    }
    return 'test-value';
  }),
};
```

## FAQ

**Q: Do I need to restart after changing module.config.json?**
A: Yes, or run `npm run config:aggregate` to regenerate config.

**Q: How do ENV variables override config?**
A: Add mappings in `config/custom-environment-variables.json`. ENV vars have highest priority.

**Q: Can I have multiple config files per module?**
A: No, use one `module.config.json` per module. Organize with nested objects.

**Q: What if I need environment-specific configs?**
A: Use ENV variables to override defaults. Don't commit production secrets.

## Full Documentation

- Complete Pattern Guide: `docs/MODULE_CONFIG_PATTERN.md`
- Migration Summary: `docs/CONFIG_MIGRATION_SUMMARY.md`
- Code Examples: `examples/config-usage-example.ts`
- Config Service: `src/config/README.md`


