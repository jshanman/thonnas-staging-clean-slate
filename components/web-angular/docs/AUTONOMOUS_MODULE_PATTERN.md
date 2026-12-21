# Autonomous Module Pattern - Zero Configuration Error Handling

## Overview

This guide explains how to create **truly autonomous modules** that self-register their error handling with **ZERO changes** to files outside the module folder.

## The Angular Way: `providedIn: 'root'`

Angular's dependency injection system automatically instantiates services marked with `@Injectable({ providedIn: 'root' })`. We leverage this for autonomous module initialization.

## How It Works

```typescript
// modules/your-module/error-handler.initializer.ts
import { Injectable } from '@angular/core';
import { ErrorHandlerRegistryService } from '../../common/services/error-handler-registry.service';

@Injectable({
  providedIn: 'root'  // ← This is the magic!
})
export class YourModuleErrorHandlerInitializer {
  constructor(private errorRegistry: ErrorHandlerRegistryService) {
    // Constructor runs automatically during app startup
    this.initializeErrorHandling();
  }

  private initializeErrorHandling(): void {
    this.errorRegistry.registerHandler({
      urlPattern: /\/your-module\//,
      suppressNotification: true
    });

    this.errorRegistry.registerErrorCodeMappings([
      {
        code: 'YOUR_ERROR_CODE',
        messageKey: 'errors.your_module.error',
        fallbackMessage: 'Error message'
      }
    ]);
  }
}
```

**What happens:**
1. ✅ Angular's DI system sees `providedIn: 'root'`
2. ✅ Automatically instantiates the service during app startup
3. ✅ Constructor runs and registers error handlers
4. ✅ Module is now registered - no imports needed anywhere!

## Benefits

### ✅ Zero Configuration
- **No imports** in `app.config.ts`
- **No providers array** changes
- **No APP_INITIALIZER** boilerplate
- **Just works™**

### ✅ Truly Autonomous
- Module exists → Module registers itself
- No coupling to app configuration
- Can be added/removed by just adding/deleting folder

### ✅ Angular Standard Pattern
- Uses built-in DI features
- No custom initialization logic
- Tree-shakeable (unused modules removed from bundle)

### ✅ Discovery
- Easy to understand: "It's a service with providedIn root"
- Standard Angular pattern developers know
- Clear initialization point in constructor

## Creating an Autonomous Module

### Step 1: Create Initializer Service

```typescript
// modules/your-module/error-handler.initializer.ts
import { Injectable } from '@angular/core';
import { ErrorHandlerRegistryService } from '../../common/services/error-handler-registry.service';

@Injectable({
  providedIn: 'root'
})
export class YourModuleErrorHandlerInitializer {
  constructor(private errorRegistry: ErrorHandlerRegistryService) {
    this.registerErrorHandlers();
  }

  private registerErrorHandlers(): void {
    // Register your error handling here
  }
}
```

### Step 2: That's It!

**No Step 2.** The module is now autonomous.

Just by existing in the codebase, it will register itself during Angular app startup.

## Real Example: Auth Module

```typescript
// modules/auth/error-handler.initializer.ts
import { Injectable } from '@angular/core';
import { ErrorHandlerRegistryService } from '../../common/services/error-handler-registry.service';

@Injectable({
  providedIn: 'root'
})
export class AuthErrorHandlerInitializer {
  constructor(private errorRegistry: ErrorHandlerRegistryService) {
    this.initializeErrorHandling();
  }

  private initializeErrorHandling(): void {
    // Suppress notifications for auth endpoints
    this.errorRegistry.registerHandler({
      urlPattern: /\/auth\//,
      suppressNotification: true,
      priority: 1
    });

    // Except for change-password
    this.errorRegistry.registerHandler({
      urlPattern: '/auth/change-password',
      suppressNotification: false,
      priority: 10
    });

    // Register error codes
    this.errorRegistry.registerErrorCodeMappings([
      {
        code: 401,
        messageKey: 'errors.auth.unauthorized',
        fallbackMessage: 'Unauthorized access'
      },
      {
        code: 'INVALID_CREDENTIALS',
        messageKey: 'errors.auth.invalid_credentials',
        fallbackMessage: 'Invalid email or password'
      }
    ]);
  }
}
```

**Result:** Auth module error handling is now active. No changes needed outside `modules/auth/` folder!

## Module Templates

### Template 1: Simple Error Code Mappings

```typescript
@Injectable({ providedIn: 'root' })
export class YourModuleErrorHandlerInitializer {
  constructor(private errorRegistry: ErrorHandlerRegistryService) {
    this.errorRegistry.registerErrorCodeMappings([
      {
        code: 'MODULE_ERROR',
        messageKey: 'errors.your_module.error',
        fallbackMessage: 'Module error occurred'
      }
    ]);
  }
}
```

### Template 2: Suppress Notifications

```typescript
@Injectable({ providedIn: 'root' })
export class YourModuleErrorHandlerInitializer {
  constructor(private errorRegistry: ErrorHandlerRegistryService) {
    // Module handles its own errors
    this.errorRegistry.registerHandler({
      urlPattern: /\/your-module\//,
      suppressNotification: true
    });
  }
}
```

### Template 3: Complex Error Resolution

```typescript
@Injectable({ providedIn: 'root' })
export class PaymentErrorHandlerInitializer {
  constructor(private errorRegistry: ErrorHandlerRegistryService) {
    this.errorRegistry.registerHandler({
      urlPattern: /\/payments\//,
      messageResolver: (error: HttpErrorResponse) => {
        const code = error.error?.error?.code;
        switch (code) {
          case 'INSUFFICIENT_FUNDS':
            return 'errors.payment.insufficient_funds';
          case 'CARD_DECLINED':
            return 'errors.payment.card_declined';
          default:
            return null; // Use default handling
        }
      }
    });
  }
}
```

## File Naming Convention

**Recommended naming:**
- `error-handler.initializer.ts` - Clear purpose, searchable
- Class name: `{Module}ErrorHandlerInitializer`

**Examples:**
- `modules/auth/error-handler.initializer.ts` → `AuthErrorHandlerInitializer`
- `modules/users/error-handler.initializer.ts` → `UsersErrorHandlerInitializer`
- `modules/payment/error-handler.initializer.ts` → `PaymentErrorHandlerInitializer`

## When Does Initialization Happen?

Angular instantiates `providedIn: 'root'` services during **app bootstrap**, before any components are created.

**Initialization order:**
1. Angular creates root injector
2. Instantiates all `providedIn: 'root'` services
3. Constructors run (error handlers register)
4. App components initialize
5. HTTP requests can now use registered error handlers

This ensures error handlers are ready before any HTTP calls are made.

## Dependency Order

If one module's error handler depends on another module's service:

```typescript
@Injectable({ providedIn: 'root' })
export class ModuleAErrorHandlerInitializer {
  constructor(
    private errorRegistry: ErrorHandlerRegistryService,
    private moduleBService: ModuleBService  // ← Dependency
  ) {
    // Both services are available because providedIn: 'root'
    // Angular handles dependency resolution automatically
    this.initialize();
  }
}
```

Angular's DI resolves dependencies automatically. Just inject what you need!

## Testing Autonomous Modules

```typescript
import { TestBed } from '@angular/core/testing';
import { ErrorHandlerRegistryService } from '../../common/services/error-handler-registry.service';
import { YourModuleErrorHandlerInitializer } from './error-handler.initializer';

describe('YourModule Error Handling', () => {
  let errorRegistry: ErrorHandlerRegistryService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      // No need to provide the initializer explicitly
      // It's providedIn: 'root', so it's automatically available
    });
    
    errorRegistry = TestBed.inject(ErrorHandlerRegistryService);
    // Constructor has already run, handlers are registered
  });

  it('should register error handlers', () => {
    const mapping = errorRegistry.getErrorMessageKey('YOUR_ERROR_CODE');
    expect(mapping?.messageKey).toBe('errors.your_module.error');
  });

  it('should suppress notifications', () => {
    expect(errorRegistry.shouldSuppressNotification('/api/your-module/endpoint'))
      .toBe(true);
  });
});
```

## Adding a New Module Checklist

When creating a new module with error handling:

- [ ] **Create** `modules/your-module/error-handler.initializer.ts`
- [ ] **Mark with** `@Injectable({ providedIn: 'root' })`
- [ ] **Register handlers** in constructor
- [ ] **Add translation keys** to language files
- [ ] **Test** error scenarios
- [ ] **Done!** No other files need changes

## Removing a Module

To remove a module:

1. Delete the module folder
2. That's it!

Angular's tree-shaking will remove the code from production bundle.

## Common Patterns

### Pattern 1: Conditional Registration

Register handlers only in certain environments:

```typescript
@Injectable({ providedIn: 'root' })
export class DevToolsErrorHandlerInitializer {
  constructor(
    private errorRegistry: ErrorHandlerRegistryService,
    private config: ConfigService
  ) {
    if (config.isDevelopment()) {
      this.registerDevErrorHandlers();
    }
  }
}
```

### Pattern 2: Feature Flag Integration

Register handlers based on feature flags:

```typescript
@Injectable({ providedIn: 'root' })
export class ExperimentalErrorHandlerInitializer {
  constructor(
    private errorRegistry: ErrorHandlerRegistryService,
    private featureFlags: FeatureFlagService
  ) {
    if (featureFlags.isEnabled('enhanced-errors')) {
      this.registerEnhancedHandlers();
    }
  }
}
```

### Pattern 3: Shared Handler Configuration

Multiple modules can share configuration:

```typescript
// common/error-handlers/api-error-config.ts
export const API_ERROR_CODES = [
  { code: 400, messageKey: 'errors.http.bad_request', ... },
  { code: 404, messageKey: 'errors.http.not_found', ... },
];

// modules/users/error-handler.initializer.ts
@Injectable({ providedIn: 'root' })
export class UsersErrorHandlerInitializer {
  constructor(private errorRegistry: ErrorHandlerRegistryService) {
    this.errorRegistry.registerErrorCodeMappings(API_ERROR_CODES);
  }
}
```

## Migration from Provider Pattern

If you previously used the provider pattern:

### Before (Provider Pattern)
```typescript
// modules/auth/error-handler.providers.ts
export function provideAuthErrorHandling(): EnvironmentProviders { ... }

// app.config.ts
providers: [
  provideAuthErrorHandling(), // ← Required import
]
```

### After (Autonomous Pattern)
```typescript
// modules/auth/error-handler.initializer.ts
@Injectable({ providedIn: 'root' })
export class AuthErrorHandlerInitializer {
  constructor(errorRegistry: ErrorHandlerRegistryService) { ... }
}

// app.config.ts
// ← Nothing! No imports needed!
```

**Migration steps:**
1. Create `error-handler.initializer.ts` in module
2. Move registration logic from provider to constructor
3. Delete `error-handler.providers.ts`
4. Remove import from `app.config.ts`
5. Done!

## Performance Considerations

**Q: Won't instantiating all these services slow down app startup?**

A: No, because:
1. Services are lightweight (just registration logic)
2. Registration is synchronous and fast (<1ms per module)
3. Angular's DI is highly optimized
4. Tree-shaking removes unused modules from bundle

**Q: What if I have 50+ modules?**

A: Still fine! Registration is additive:
- 10 modules: ~10ms total startup overhead
- 50 modules: ~50ms total startup overhead
- Negligible compared to app bootstrap time

## Troubleshooting

### Problem: Error handlers not registering

**Check:**
- Service has `@Injectable({ providedIn: 'root' })`
- File is imported somewhere (or export barrel exists)
- No TypeScript/lint errors preventing compilation

**Solution:** Ensure the file is included in the TypeScript compilation. If it's never imported, it might be tree-shaken out even with `providedIn: 'root'`.

### Problem: Handlers registered in wrong order

**Solution:** Services with `providedIn: 'root'` instantiate in dependency order. If you need specific order, create a dependency chain:

```typescript
@Injectable({ providedIn: 'root' })
export class ModuleBInitializer {
  constructor(
    private errorRegistry: ErrorHandlerRegistryService,
    private moduleAInitializer: ModuleAInitializer  // ← Forces order
  ) {
    // This runs AFTER ModuleAInitializer
  }
}
```

## Comparison with Other Patterns

### vs. APP_INITIALIZER Provider Pattern
| Aspect | providedIn: 'root' | APP_INITIALIZER |
|--------|-------------------|-----------------|
| Configuration | None | Required in app.config |
| Autonomy | Fully autonomous | Requires import |
| Boilerplate | Minimal | Provider factory needed |
| Discoverability | Service class | Factory function |

### vs. NgModule forRoot()
| Aspect | providedIn: 'root' | NgModule.forRoot() |
|--------|-------------------|-------------------|
| Bundle Size | Tree-shakeable | Not tree-shakeable |
| Standalone | Compatible | Not compatible |
| Verbosity | Low | High |
| Modern | ✅ Yes | ❌ Legacy pattern |

## Recommendations

✅ **Use `providedIn: 'root'` pattern when:**
- You want truly autonomous modules
- No imports outside module folder is a requirement
- Using standalone components
- Modern Angular approach is desired

⚠️ **Consider provider pattern when:**
- You need explicit control over initialization order
- You want to see all modules in one place (app.config)
- You need to conditionally include modules at app level

## Real-World Example Structure

```
modules/
├── auth/
│   ├── error-handler.initializer.ts   ← Auto-registers
│   ├── services/
│   ├── guards/
│   └── index.ts
├── users/
│   ├── error-handler.initializer.ts   ← Auto-registers
│   ├── services/
│   └── index.ts
├── payment/
│   ├── error-handler.initializer.ts   ← Auto-registers
│   ├── services/
│   └── index.ts
└── admin/
    ├── error-handler.initializer.ts   ← Auto-registers
    ├── services/
    └── index.ts
```

**app.config.ts:**
```typescript
export const appConfig: ApplicationConfig = {
  providers: [
    provideHttpClient(withInterceptors([errorInterceptor])),
    // No module error handler imports needed! ✨
  ]
};
```

All modules automatically register themselves. True autonomy!

## Summary

The `providedIn: 'root'` pattern provides:
- ✅ **Zero configuration** - No imports outside module
- ✅ **Angular standard** - Uses built-in DI features
- ✅ **Truly autonomous** - Modules self-register
- ✅ **Tree-shakeable** - Unused code removed
- ✅ **Type-safe** - Full TypeScript support
- ✅ **Testable** - Standard Angular testing patterns

This is the Angular way for autonomous module initialization.

## Related Documentation

- **Registry Service**: [error-handler-registry.service.ts](../services/error-handler-registry.service.ts)
- **Error Interceptor**: [error.interceptor.ts](./error.interceptor.ts)
- **Auth Example**: [modules/auth/error-handler.initializer.ts](../../modules/auth/error-handler.initializer.ts)
- **Common Errors**: [common-error-handler.initializer.ts](./common-error-handler.initializer.ts)


