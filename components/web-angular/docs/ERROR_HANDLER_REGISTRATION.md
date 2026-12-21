# Error Handler Registration Guide

This guide explains how to register custom error handling behavior for your modules using the `ErrorHandlerRegistryService`.

## Overview

The error interceptor has been refactored to be **module-agnostic** using a registry pattern. Modules can now register:

1. **Custom error handling behavior** for specific URL patterns
2. **Error code to translation key mappings** for internationalized error messages
3. **Custom error message resolvers** for complex error scenarios

## Quick Start

### 1. Register Error Handler in Your Module

```typescript
import { inject } from '@angular/core';
import { ErrorHandlerRegistryService } from '../common/services/error-handler-registry.service';

export function setupAuthErrorHandling() {
  const errorRegistry = inject(ErrorHandlerRegistryService);

  // Suppress automatic notifications for auth endpoints
  errorRegistry.registerHandler({
    urlPattern: /\/auth\//,
    suppressNotification: true,
    priority: 1
  });

  // Allow notifications for specific endpoint
  errorRegistry.registerHandler({
    urlPattern: '/auth/change-password',
    suppressNotification: false,
    priority: 10 // Higher priority = more specific
  });
}
```

### 2. Register Error Code Mappings

```typescript
export function setupAuthErrorMappings() {
  const errorRegistry = inject(ErrorHandlerRegistryService);

  errorRegistry.registerErrorCodeMappings([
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
```

### 3. Add to app.config.ts

```typescript
import { ApplicationConfig, APP_INITIALIZER } from '@angular/core';
import { ErrorHandlerRegistryService } from './common/services/error-handler-registry.service';

export const appConfig: ApplicationConfig = {
  providers: [
    // ... other providers
    {
      provide: APP_INITIALIZER,
      useFactory: () => {
        return () => {
          const errorRegistry = inject(ErrorHandlerRegistryService);
          setupAuthErrorHandling();
          setupAuthErrorMappings();
        };
      },
      multi: true,
      deps: [ErrorHandlerRegistryService]
    }
  ]
};
```

## Configuration Options

### ErrorHandlerConfig

```typescript
interface ErrorHandlerConfig {
  // URL pattern to match (string or RegExp)
  urlPattern: string | RegExp;
  
  // Suppress automatic error notifications for this endpoint
  suppressNotification?: boolean;
  
  // Custom error message resolver function
  messageResolver?: (error: HttpErrorResponse) => string | null;
  
  // Priority for handler matching (higher = higher priority)
  priority?: number;
}
```

### ErrorCodeMapping

```typescript
interface ErrorCodeMapping {
  // HTTP status code (number) or custom error code (string)
  code: number | string;
  
  // Translation key for the error message
  messageKey: string;
  
  // Fallback message if translation is not available
  fallbackMessage?: string;
}
```

## Common Patterns

### Pattern 1: Suppress Notifications for Entire Module

```typescript
// Module handles its own error notifications
errorRegistry.registerHandler({
  urlPattern: /\/auth\//,
  suppressNotification: true
});
```

### Pattern 2: Override for Specific Endpoint

```typescript
// General rule
errorRegistry.registerHandler({
  urlPattern: /\/auth\//,
  suppressNotification: true,
  priority: 1
});

// Specific override (higher priority wins)
errorRegistry.registerHandler({
  urlPattern: '/auth/change-password',
  suppressNotification: false,
  priority: 10
});
```

### Pattern 3: Custom Error Message Resolver

```typescript
errorRegistry.registerHandler({
  urlPattern: /\/payments\//,
  messageResolver: (error: HttpErrorResponse) => {
    const errorCode = error.error?.error?.code;
    
    switch (errorCode) {
      case 'INSUFFICIENT_FUNDS':
        return 'errors.payment.insufficient_funds';
      case 'CARD_DECLINED':
        return 'errors.payment.card_declined';
      default:
        return null; // Use default error handling
    }
  }
});
```

### Pattern 4: HTTP Status Code Mapping

```typescript
// Map status codes to translation keys
errorRegistry.registerErrorCodeMappings([
  {
    code: 400,
    messageKey: 'errors.http.bad_request',
    fallbackMessage: 'Bad request'
  },
  {
    code: 404,
    messageKey: 'errors.http.not_found',
    fallbackMessage: 'Resource not found'
  }
]);
```

### Pattern 5: Custom Error Code Mapping

```typescript
// Map custom error codes from API responses
errorRegistry.registerErrorCodeMappings([
  {
    code: 'INVALID_CREDENTIALS',
    messageKey: 'errors.auth.invalid_credentials',
    fallbackMessage: 'Invalid email or password'
  },
  {
    code: 'EMAIL_ALREADY_EXISTS',
    messageKey: 'errors.auth.email_exists',
    fallbackMessage: 'This email is already registered'
  }
]);
```

## Translation File Structure

Add corresponding translation keys to your language files:

```json
// assets/i18n/en.json
{
  "errors": {
    "generic": "Error {{status}}: {{statusText}}",
    "http": {
      "bad_request": "Invalid request",
      "not_found": "Resource not found",
      "server_error": "Server error occurred"
    },
    "auth": {
      "unauthorized": "You are not authorized",
      "forbidden": "Access denied",
      "invalid_credentials": "Invalid email or password",
      "token_expired": "Your session has expired",
      "email_exists": "This email is already registered"
    },
    "payment": {
      "insufficient_funds": "Insufficient funds",
      "card_declined": "Your card was declined",
      "timeout": "Payment processing timed out"
    }
  }
}
```

## Error Message Priority

The interceptor resolves error messages in the following order:

1. **Custom message resolver** from registered handler
2. **HTTP status code mapping** (e.g., 401, 404, 500)
3. **Custom error code mapping** from response body (`error.error.error.code`)
4. **Server error message** from response (`error.error.error.message`)
5. **Generic fallback** with status and statusText

## Priority System

When multiple handlers match the same URL, the handler with the **highest priority** wins:

```typescript
// This matches /api/auth/login (priority 1)
errorRegistry.registerHandler({
  urlPattern: /\/auth\//,
  suppressNotification: true,
  priority: 1
});

// This matches /api/auth/change-password (priority 10 - WINS)
errorRegistry.registerHandler({
  urlPattern: '/auth/change-password',
  suppressNotification: false,
  priority: 10
});
```

**Default priority**: 0 (if not specified)

## Testing Your Error Handlers

```typescript
import { TestBed } from '@angular/core/testing';
import { ErrorHandlerRegistryService } from './error-handler-registry.service';

describe('Auth Error Handling', () => {
  let errorRegistry: ErrorHandlerRegistryService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [ErrorHandlerRegistryService]
    });
    errorRegistry = TestBed.inject(ErrorHandlerRegistryService);
    
    // Register your handlers
    setupAuthErrorHandling();
  });

  it('should suppress notifications for auth endpoints', () => {
    expect(errorRegistry.shouldSuppressNotification('/api/auth/login')).toBe(true);
  });

  it('should allow notifications for change-password', () => {
    expect(errorRegistry.shouldSuppressNotification('/api/auth/change-password')).toBe(false);
  });

  it('should return translated error message', () => {
    const mapping = errorRegistry.getErrorMessageKey(401);
    expect(mapping?.messageKey).toBe('errors.auth.unauthorized');
  });
});
```

## Migration from Old Interceptor

### Before (Hardcoded)

```typescript
// Old approach - hardcoded in interceptor
const isAuthEndpoint = req.url.includes('/auth/');
const isChangePassword = req.url.includes('/auth/change-password');

if (!isAuthEndpoint || isChangePassword) {
  notificationService.showError(errorMessage);
}
```

### After (Registry-based)

```typescript
// New approach - registered in auth module
export function setupAuthErrorHandling() {
  const errorRegistry = inject(ErrorHandlerRegistryService);
  
  errorRegistry.registerHandler({
    urlPattern: /\/auth\//,
    suppressNotification: true,
    priority: 1
  });
  
  errorRegistry.registerHandler({
    urlPattern: '/auth/change-password',
    suppressNotification: false,
    priority: 10
  });
}
```

## Best Practices

1. **Register handlers in module initialization** or `app.config.ts`
2. **Use higher priority for more specific patterns** (10 for specific, 1 for general)
3. **Always provide fallback messages** for error code mappings
4. **Use translation keys** for internationalization support
5. **Return `null` from message resolver** to fall back to default handling
6. **Test your error handlers** with unit tests
7. **Document custom error codes** in your module

## Troubleshooting

### Error messages not showing

- Check if `suppressNotification: true` is set for your endpoint
- Verify your URL pattern matches the actual request URL
- Check priority values if multiple handlers match

### Translation not working

- Ensure translation key exists in your language files
- Verify `I18nService` is properly configured
- Check browser console for translation warnings
- Provide fallback messages for missing translations

### Handler not matching

- Use regex patterns for flexible matching: `/\/auth\//`
- Check URL pattern includes full path from API base
- Verify handler is registered before first HTTP request

## See Also

- [error-handler-registration.example.ts](./error-handler-registration.example.ts) - Complete examples
- [error-handler-registry.service.ts](../services/error-handler-registry.service.ts) - Registry implementation
- [error.interceptor.ts](./error.interceptor.ts) - Interceptor implementation
- [I18n Quick Start](../i18n/QUICK_START.md) - Translation setup


