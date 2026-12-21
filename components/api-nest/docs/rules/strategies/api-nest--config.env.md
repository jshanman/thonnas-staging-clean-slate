# Strategy Implementation: config.env

**Component/Module:** api-nest  
**Strategy:** `config.env`  
**Category:** config  
**Purpose:** Type-safe environment configuration with module-specific namespacing

---

## Implementation Approach

### Overview

Implements type-safe configuration management using `config` npm package with JSON files. Supports environment-specific configs (development, staging, production) with module namespacing. Environment variables mapped via `custom-environment-variables.json`.

### Technology Stack

- **config** - Node.js configuration management library
- **ConfigService** - Custom wrapper providing type-safe access
- **JSON files** - Configuration storage (`default.json`, `production.json`, etc.)
- **TypeScript** - Type safety for configuration values

### Key Components

- **ConfigService** (`src/config/config.service.ts`) - Type-safe configuration wrapper
- **ConfigModule** (`src/config/config.module.ts`) - Global module providing ConfigService
- **config/default.json** - Default configuration values with module namespacing
- **config/custom-environment-variables.json** - ENV variable to config key mapping
- **config/{environment}.json** - Environment-specific overrides

---

## Code Patterns

### Basic Usage

```typescript
@Injectable()
export class AuthService {
  constructor(private readonly configService: ConfigService) {}

  getJwtSecret(): string {
    // Type-safe access with dot notation
    return this.configService.get<string>('auth.jwt.secret');
  }

  getJwtExpiresIn(): string {
    // With default value fallback
    return this.configService.get<string>('auth.jwt.expiresIn', '15m');
  }
}
```

### Advanced Patterns

**Module-Specific Configuration:**
```typescript
// Get entire module config with type safety
interface AuthConfig {
  jwt: {
    secret: string;
    expiresIn: string;
    refreshSecret: string;
    refreshExpiresIn: string;
  };
  passwordReset: {
    tokenExpirationMinutes: number;
    resetUrl: string;
  };
}

const authConfig = this.configService.get<AuthConfig>('auth');
const jwtSecret = authConfig.jwt.secret;
```

**Direct Config Access:**
```typescript
// For performance-critical paths still go through get()
const port = this.configService.get<number>('runtime.port');
const corsOrigin = this.configService.get<string | string[]>('cors.origin');
```

**Module Registration:**
```typescript
@Module({
  imports: [
    JwtModule.registerAsync({
      useFactory: (configService: ConfigService) => ({
        secret: configService.get<string>('auth.jwt.secret'),
        signOptions: { expiresIn: configService.get<string>('auth.jwt.expiresIn') },
      }),
      inject: [ConfigService],
    }),
  ],
})
export class AuthModule {}
```

---

## Configuration

### Required Settings

**config/default.json** (module namespacing; file is generated — see `thonnas-config.json` `config.default`):
```json
{
  "app": {
    "name": "thonnas-api",
    "version": "1.0.0"
  },
  "runtime": {
    "port": 3000,
    "environment": "development"
  },
  "auth": {
    "jwt": {
      "secret": "your-secret-key-change-in-production",
      "expiresIn": "15m"
    }
  },
  "database": {
    "dsn": "mongodb://localhost:27017",
    "database": "thonnas"
  }
}
```

**config/custom-environment-variables.json** (ENV mapping):
```json
{
  "runtime": {
    "port": "PORT",
    "environment": "NODE_ENV"
  },
  "auth": {
    "jwt": {
      "secret": "JWT_SECRET",
      "expiresIn": "JWT_EXPIRES_IN"
    }
  },
  "database": {
    "dsn": "MONGO_URI"
  }
}
```

### Environment Variables

Configuration accessed via ENV vars mapped in `custom-environment-variables.json`:
- `PORT` → `runtime.port`
- `NODE_ENV` → `runtime.environment`
- `JWT_SECRET` → `auth.jwt.secret`
- `MONGO_URI` → `database.dsn` (if you add that mapping; Thonnas typically uses `DBT_MONGO_INTERNAL_DSN` → `database.dsn`)

Installable feature modules contribute their own ENV mappings under the module's own namespace when added to a project.

Priority: ENV vars > {environment}.json > default.json

---

## Best Practices

- ✅ **NEVER use process.env directly** - Always use ConfigService for type safety
- ✅ **Add all ENV vars to custom-environment-variables.json** - Centralized mapping
- ✅ **Provide defaults in default.json** - Fallback values for development
- ✅ **Use module namespacing** - Group configs by module (auth.*, database.*, etc.)
- ✅ **Type-safe access** - Use generics with get<T>() method

---

## Common Pitfalls

### ❌ Direct process.env Access

**Wrong:**
```typescript
const jwtSecret = process.env['JWT_SECRET'] || 'default-secret';
```

**Correct:**
```typescript
const jwtSecret = this.configService.get<string>('auth.jwt.secret');
```

### ❌ Missing Environment Variable Mapping

**Wrong:**
```typescript
// Using NEW_FEATURE_FLAG but not mapped in custom-environment-variables.json
const enabled = this.configService.get('feature.newFeature');
```

**Correct:**
```json
// custom-environment-variables.json
{
  "feature": {
    "newFeature": "NEW_FEATURE_FLAG"
  }
}
```

---

## Testing Strategy

### Unit Tests

```typescript
describe('ConfigService', () => {
  let service: ConfigService;

  beforeEach(() => {
    service = new ConfigService();
  });

  it('should get configuration value by key', () => {
    const port = service.get<number>('runtime.port');
    expect(port).toBe(3000);
  });

  it('should return default value when key not found', () => {
    const value = service.get<string>('nonexistent.key', 'default');
    expect(value).toBe('default');
  });

  it('should get module config', () => {
    const authConfig = configService.get<AuthConfig>('auth');
    expect(authConfig.jwt).toBeDefined();
    expect(authConfig.jwt.secret).toBeDefined();
  });
});
```

### Integration Tests

Test environment-specific configuration loading: set ENV vars → load ConfigModule → verify values override defaults → test module registration with config values.

---

## Security Considerations

- ✅ **Never commit secrets** - Use .env.local (gitignored) or secret management
- ✅ **Validate production secrets** - Ensure strong secrets in production ENV
- ✅ **Use separate configs per environment** - Different secrets for dev/staging/prod
- ✅ **Restrict config file access** - Limit read permissions on production configs
- ✅ **Log config keys, not values** - Never log sensitive config values

---

## Performance Optimization

- **Cache config values** - Store frequently accessed values in service properties
- **Cache repeated lookups** - store `const port = configService.get<number>('runtime.port')` once if you call it frequently
- **Global module** - ConfigModule registered globally, no repeated imports needed
- **Lazy evaluation** - Config loaded once at startup, not per request

---

## Related Strategies

- `auth.jwt` - Uses ConfigService for JWT secrets and expiration
- `storage.postgres` - Uses ConfigService for database connection strings
- `observe.metrics.otel` - Uses ConfigService for OpenTelemetry configuration
- `comms.events.pub-sub` - Uses ConfigService for broker URLs

---

## See Also

- [api-nest.md](../api-nest.md) - Full component/module documentation
- [config npm package](https://github.com/node-config/node-config)
- [ConfigService README](../../src/config/README.md)

