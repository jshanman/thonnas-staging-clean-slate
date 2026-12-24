# Module Configuration Pattern

## Overview

This document describes the module-agnostic configuration system used in the API component. The system allows each module to define its own configuration independently while maintaining a centralized, hierarchical configuration structure.

## Core Principles

1. **Module Independence**: Each module declares its own configuration without the ThonnasConfigService knowing about it
2. **Automatic Aggregation**: Module configs are automatically discovered and merged at build/startup time
3. **Hierarchical Overrides**: Configuration follows a clear precedence: defaults → environment files → ENV variables
4. **Type Safety**: All configuration access is type-safe using TypeScript generics
5. **Namespace Isolation**: Each module's config is namespaced under its module name

## Architecture

### Configuration Hierarchy

```
1. config/default.json (base app config + aggregated module configs)
   ↓
2. config/custom-environment-variables.json (ENV variable mappings)
   ↓
3. Environment Variables (highest priority, override everything)
```

### File Structure

```
api/
├── config/
│   ├── default.json                 # Generated file (gitignored)
│   ├── default.json.template        # Template showing structure
│   └── custom-environment-variables.json  # ENV variable mappings
├── scripts/
│   └── aggregate-module-configs.ts  # Build script to aggregate configs
└── src/
    ├── config/
    │   ├── config.module.ts         # Global config module
    │   └── config.service.ts        # Module-agnostic config service
    └── modules/
        ├── auth/
        │   └── module.config.json   # Auth module config
        ├── email/
        │   └── module.config.json   # Email module config
        └── feature-flags/
            └── module.config.json   # Feature flags config
```

## How It Works

### 1. Module Config Declaration

Each module defines its configuration in a `module.config.json` file:

**Example: `src/modules/auth/module.config.json`**
```json
{
  "jwt": {
    "secret": "default-secret-change-in-production",
    "expiresIn": "15m",
    "refreshSecret": "default-refresh-secret",
    "refreshExpiresIn": "7d"
  },
  "passwordReset": {
    "tokenExpirationMinutes": 60,
    "resetUrl": "http://localhost:4200/auth/reset-password"
  }
}
```

### 2. Automatic Aggregation

The `aggregate-module-configs.ts` script:
1. Scans `src/modules/` for all `module.config.json` files
2. Extracts the module name from the path (e.g., `auth`, `email`)
3. Merges each module's config under its module name namespace
4. Generates `config/default.json` with the aggregated result

**Generated `config/default.json` structure:**
```json
{
  "app": { "port": 3000, "environment": "development" },
  "database": { "uri": "mongodb://localhost:27017" },
  "auth": {
    "jwt": { "secret": "...", "expiresIn": "15m" }
  },
  "email": {
    "provider": "console", "from": "noreply@example.com"
  }
}
```

### 3. Environment Variable Mapping

`config/custom-environment-variables.json` maps ENV variables to config keys:

```json
{
  "auth": {
    "jwt": {
      "secret": "JWT_SECRET",
      "expiresIn": "JWT_EXPIRES_IN"
    }
  }
}
```

This allows `JWT_SECRET` ENV variable to override `auth.jwt.secret` in the config.

### 4. Configuration Access

**Type-safe access:**
```typescript
import { ThonnasConfigService } from '@/common/thonnas/config';

@Injectable()
export class AuthService {
  constructor(private readonly configService: ThonnasConfigService) {}

  getJwtSecret(): string {
    // Access module-specific config
    return this.configService.get<string>('auth.jwt.secret');
  }

  getJwtConfig(): JwtConfig {
    // Get entire module config in one call
    return this.configService.get<JwtConfig>('auth');
  }
}
```

**App-level config access:**
```typescript
const port = configService.port;  // Convenience getter
const env = configService.environment;  // App-level config
```

## Creating a New Module with Config

### Step 1: Create Unified Module Config File

Create `src/modules/{your-module}/module.config.json` with both config defaults and environment mappings:

```json
{
  "config": {
    "apiKey": "default-key",
    "timeout": 5000,
    "retries": 3,
    "endpoints": {
      "primary": "http://localhost:8080",
      "fallback": "http://localhost:8081"
    }
  },
  "exports": [
    { "name": "YOUR_MODULE_API_KEY", "selfImportPath": "apiKey" },
    { "name": "YOUR_MODULE_TIMEOUT", "selfImportPath": "timeout" },
    { "name": "YOUR_MODULE_PRIMARY_ENDPOINT", "selfImportPath": "endpoints.primary" }
  ]
}
```

**Key Points:**
- `config` section: Default values for development and fallbacks
- `exports` section: Declares which values should become environment variables via `name` + `selfImportPath`
- Keep the structure consistent so downstream code can call `configService.get('module.key')`

### Step 2: Regenerate Config

Run the aggregation scripts:
```bash
npm run config:aggregate
```

This runs both:
- `config:aggregate:defaults` - Generates `config/default.json`
- `config:aggregate:env-mappings` - Generates `config/custom-environment-variables.json`

This automatically happens on `npm run build` and `npm start` via prebuild/prestart hooks.

### Step 3: Access Config in Your Module

```typescript
import { Injectable } from '@nestjs/common';
import { ThonnasConfigService } from '@/common/thonnas/config';

interface YourModuleConfig {
  apiKey: string;
  timeout: number;
  retries: number;
  endpoints: {
    primary: string;
    fallback: string;
  };
}

@Injectable()
export class YourService {
  private readonly config: YourModuleConfig;

  constructor(private readonly configService: ThonnasConfigService) {
    // Load entire module config once in constructor
    this.config = this.configService.get<YourModuleConfig>('your-module');
  }

  performAction(): void {
    // Use config
    console.log(`Using API key: ${this.config.apiKey}`);
    console.log(`Timeout: ${this.config.timeout}ms`);
  }

  // Or access specific values directly
  getApiKey(): string {
    return this.configService.get<string>('your-module.apiKey');
  }
}
```

## Configuration Best Practices

### 1. Use Descriptive Keys (Consistent Across Both Sections)
```json
// ✅ Good - Same keys in both sections
{
  "config": {
    "jwt": {
      "accessTokenSecret": "default-secret",
      "accessTokenExpiresIn": "15m",
      "refreshTokenSecret": "default-refresh",
      "refreshTokenExpiresIn": "7d"
    }
  },
  "exports": [
    { "name": "JWT_ACCESS_SECRET", "selfImportPath": "jwt.accessTokenSecret" },
    { "name": "JWT_ACCESS_EXPIRES", "selfImportPath": "jwt.accessTokenExpiresIn" },
    { "name": "JWT_REFRESH_SECRET", "selfImportPath": "jwt.refreshTokenSecret" },
    { "name": "JWT_REFRESH_EXPIRES", "selfImportPath": "jwt.refreshTokenExpiresIn" }
  ]
}

// ❌ Bad - Inconsistent keys between sections
{
  "config": {
    "jwt": { "secret": "...", "time": "15m" }
  },
  "exports": [
    { "name": "JWT_SECRET", "selfImportPath": "jwt.accessTokenSecret" },
    { "name": "JWT_EXPIRES", "selfImportPath": "jwt.time" }
  ]
}
```

### 2. Provide Sensible Defaults (in config section)
```json
{
  "config": {
    "timeout": 5000,        // Always include default
    "retries": 3,           // Default for development
    "enableCache": true     // Safe default
  },
  "exports": [
    { "name": "YOUR_MODULE_TIMEOUT", "selfImportPath": "timeout" },
    { "name": "YOUR_MODULE_RETRIES", "selfImportPath": "retries" },
    { "name": "YOUR_MODULE_ENABLE_CACHE", "selfImportPath": "enableCache" }
  ]
}
```

### 3. Group Related Settings (consistent structure in both sections)
```json
{
  "config": {
    "smtp": {
      "host": "smtp.example.com",
      "port": 587,
      "secure": false,
      "auth": {
        "user": null,
        "pass": null
      }
    }
  },
  "exports": [
    { "name": "SMTP_HOST", "selfImportPath": "smtp.host" },
    { "name": "SMTP_PORT", "selfImportPath": "smtp.port" },
    { "name": "SMTP_SECURE", "selfImportPath": "smtp.secure" },
    { "name": "SMTP_USER", "selfImportPath": "smtp.auth.user" },
    { "name": "SMTP_PASS", "selfImportPath": "smtp.auth.pass" }
  ]
}
```

### 4. Document Required vs Optional

Add a comment file alongside your module.config.json:

**`src/modules/auth/module.config.md`:**
```markdown
# Auth Module Configuration

## Required (must be set via ENV variables in production)
- `auth.jwt.secret` - JWT signing secret
- `auth.jwt.refreshSecret` - Refresh token secret

## Optional (have sensible defaults)
- `auth.jwt.expiresIn` - Default: "15m"
- `auth.passwordReset.tokenExpirationMinutes` - Default: 60
```

### 5. Validate Critical Config at Startup

```typescript
@Injectable()
export class AuthService implements OnModuleInit {
  constructor(private readonly configService: ThonnasConfigService) {}

  onModuleInit() {
    const jwtSecret = this.configService.get<string>('auth.jwt.secret');
    if (!jwtSecret || jwtSecret === 'default-secret-change-in-production') {
      throw new Error('JWT secret must be set via JWT_SECRET environment variable');
    }
  }
}
```

## Testing with Mocked Config

```typescript
import { Test } from '@nestjs/testing';
import { ThonnasConfigService } from '@/common/thonnas/config';
import { YourService } from './your.service';

describe('YourService', () => {
  let service: YourService;
  let configService: jest.Mocked<ThonnasConfigService>;

  beforeEach(async () => {
    const mockConfigService = {
      get: jest.fn(),
      has: jest.fn(),
      config: {} as any,
    } as unknown as jest.Mocked<ThonnasConfigService>;

    const module = await Test.createTestingModule({
      providers: [
        YourService,
        { provide: ThonnasConfigService, useValue: mockConfigService },
      ],
    }).compile();

    service = module.get<YourService>(YourService);
    configService = module.get(ThonnasConfigService);
  });

  it('should use config values', () => {
    configService.get.mockReturnValue('test-value');

    const result = service.getApiKey();

    expect(result).toBe('test-value');
    expect(configService.get).toHaveBeenCalledWith('your-module.apiKey');
  });
});
```

## Migration Guide from Old ConfigService

### Old Pattern (Module-Specific Getters)
```typescript
// ❌ Old way - ConfigService had hardcoded module knowledge
class ConfigService {
  get jwt(): JwtConfig {
    return {
      secret: this.get('JWT_SECRET'),
      expiresIn: this.get('JWT_EXPIRES_IN'),
    };
  }
}

// Usage
const jwtConfig = configService.jwt;
```

### New Pattern (Module-Agnostic)
```typescript
// ✅ New way - ConfigService is generic
class ConfigService {
  get<T>(key: string): T {
    return config.get<T>(key);
  }
}

// Usage
const jwtSecret = configService.get<string>('auth.jwt.secret');
// or
const authConfig = configService.get<AuthConfig>('auth');
```

### Migration Steps

1. **Create module.config.json** for your module
2. **Update ENV variable mappings** in custom-environment-variables.json
3. **Replace old getter calls** with `configService.get('module.key')`
4. **Update tests** to mock the generic `get()` method

**Example Migration:**

**Before:**
```typescript
const jwtSecret = this.configService.jwt.secret;
const emailFrom = this.configService.email.from;
```

**After:**
```typescript
const jwtSecret = this.configService.get<string>('auth.jwt.secret');
const emailFrom = this.configService.get<string>('email.from');
```

## Troubleshooting

### Config key not found error

**Problem:**
```

## Infra provider imports

When modules consume infra-owned values (endpoints, DSNs, dashboard URLs), prefer logical providers instead of hard-coding component keys:

```json
{
  "name": "API_NEST_ENDPOINTS",
  "provider": {
    "type": "infra",
    "priority": ["infra-docker", "infra-cdk"]
  },
  "path": "infra.apiNest"
}
```

- `type: "infra"` asks config derivations to look at every installed infra component.
- Each infra component advertises `thonnas.env_scope` (string or array, e.g., compose = `["development","local"]`, CDK = `["beta","release","production"]`). During `thonnas config resolve`, the resolver orders providers by import-level `priority`, then by matching `env_scope`, then by defaults.
- Use `priority` when a consumer must always prefer a specific infra instance (e.g., internal DSNs should stick to Docker Compose even in beta). External/public values can omit `priority` so higher environments automatically fall through to CDK.
Error: Configuration key 'auth.jwt.secret' not found
```

**Solutions:**
1. Check if `module.config.json` exists for the module
2. Run `npm run config:aggregate` to regenerate config
3. Check if ENV variable is set (if required in production)
4. Verify the key path is correct (case-sensitive)

### Module config not being loaded

**Problem:**
Module config file exists but values aren't accessible

**Solutions:**
1. Ensure file is named exactly `module.config.json`
2. Check file is in `src/modules/{module-name}/` directory
3. Verify JSON is valid (no syntax errors)
4. Run `npm run config:aggregate` and check console output
5. Check `config/default.json` to verify config was merged

### ENV variable not overriding config

**Problem:**
Set `JWT_SECRET=my-secret` but still getting default value

**Solutions:**
1. Check `custom-environment-variables.json` has correct mapping
2. Verify ENV variable name matches exactly (case-sensitive)
3. Restart the application after setting ENV variable
4. Check `NODE_ENV` isn't loading a different config file

## Summary

The module-agnostic configuration system provides:

✅ **Module Independence**: Each module owns its config
✅ **Zero Boilerplate**: Just create `module.config.json` and it works
✅ **Type Safety**: Full TypeScript support with generics
✅ **ENV Variable Support**: Easy production configuration
✅ **Testability**: Simple to mock and test
✅ **Scalability**: Add new modules without touching ThonnasConfigService

**Key Rule**: ThonnasConfigService should never have hardcoded module-specific knowledge. All module configs are accessed generically via `get<T>(key)`.


