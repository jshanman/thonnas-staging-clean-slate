# Error Reporting Service

## Overview

The Error Reporting Service automatically captures and reports client-side errors to the backend API for SRE monitoring and analysis. It provides comprehensive error tracking while protecting user privacy and ensuring a seamless user experience.

## Features

- **Automatic Error Capture**: Captures all unhandled JavaScript errors and promise rejections
- **Privacy Protection**: Sanitizes sensitive data (emails, passwords, tokens) before sending
- **Offline Support**: Queues errors when offline and sends when connection restored
- **Deduplication**: Prevents sending duplicate errors within 60-second window
- **Platform Detection**: Automatically extracts browser, OS, and device information
- **Session Tracking**: Correlates errors across user sessions
- **Fire-and-Forget**: Non-blocking error reporting doesn't impact user experience

## Usage

### Automatic Error Reporting

Error reporting is automatic for:
- Unhandled JavaScript errors
- Unhandled Promise rejections
- HTTP 5xx server errors

No manual setup required - errors are captured by the GlobalErrorHandler.

### Manual Error Reporting

You can manually report errors with additional context:

```typescript
import { ErrorReportingService } from './core/services/error-reporting.service';

export class MyComponent {
  constructor(private errorReportingService: ErrorReportingService) {}

  onAction() {
    try {
      // Your code here
      this.riskyOperation();
    } catch (error) {
      // Report error with context
      this.errorReportingService.reportError(error as Error, {
        component: 'MyComponent',
        action: 'riskyOperation',
        additionalInfo: 'User was trying to...'
      });
      
      // Handle error gracefully
      this.showErrorMessage();
    }
  }
}
```

### Error Boundaries

Use error boundaries to catch component-level rendering errors:

```typescript
<div *appErrorBoundary="errorTemplate">
  <app-dashboard></app-dashboard>
</div>

<ng-template #errorTemplate let-error="error">
  <app-error-fallback
    [title]="'Dashboard Error'"
    [message]="'Unable to load dashboard data'"
    (retry)="loadDashboard()">
  </app-error-fallback>
</ng-template>
```

### Critical Error Recovery

Display modal for critical errors:

```typescript
<app-critical-error-recovery
  *ngIf="criticalError$ | async as error"
  [errorMessage]="error.message"
  [errorDetails]="error.stack"
  (recover)="handleCriticalErrorRecovery()">
</app-critical-error-recovery>
```

## Configuration

### Environment Variables

Configure error reporting in `environment.ts` files:

```typescript
// environment.prod.ts
export const environment = {
  production: true,
  version: '1.0.0',
  enableErrorReporting: true,
  apiBaseUrl: 'https://api.example.com/api/v1'
};

// environment.ts (development)
export const environment = {
  production: false,
  version: 'dev',
  enableErrorReporting: false, // Disabled in development
  apiBaseUrl: 'http://localhost:3000/api/v1'
};
```

### Service Configuration

The service has built-in configuration:

- **API Endpoint**: `/api/v1/errors`
- **Max Retries**: 3 attempts
- **Retry Delay**: 1000ms
- **Deduplication Window**: 60 seconds
- **Max Queue Size**: 100 errors

## Error Report Structure

Errors are sent to the API with the following structure:

```typescript
{
  timestamp: "2025-10-19T12:34:56.789Z",  // ISO 8601 timestamp
  errorType: "exception",                   // 'exception', 'network', 'validation', 'crash', 'unknown'
  message: "Cannot read property 'foo' of undefined",
  stackTrace: "TypeError: Cannot read...",
  platform: "web",
  platformDetails: {
    os: "Windows 10",
    browser: "Chrome 120.0",
    device: "Desktop"
  },
  webReleaseVersion: "1.0.0",
  url: "https://app.example.com/dashboard",
  userAgent: "Mozilla/5.0...",
  userId: "user123",                        // If authenticated
  sessionId: "web-1634654096789-abc123",
  additionalData: {
    viewportSize: "1920x1080",
    networkStatus: "online (4g)",
    component: "DashboardComponent",        // Custom context
    action: "loadData"
  }
}
```

## Error Type Mapping

JavaScript errors are mapped to standardized API error types:

| JavaScript Error | API Error Type |
|-----------------|----------------|
| TypeError | exception |
| ReferenceError | exception |
| SyntaxError | exception |
| RangeError | exception |
| NetworkError | network |
| HttpErrorResponse | network |
| ValidationError | validation |
| Others | unknown |

## Privacy and Security

### Automatic Sanitization

The service automatically sanitizes:

- **Email addresses** → `[EMAIL_REDACTED]`
- **Passwords** → `password:[REDACTED]`
- **API keys** (long alphanumeric strings) → `[KEY_REDACTED]`
- **URL parameters**: `?token=abc` → `?token=[REDACTED]`
- **Sensitive context keys**: password, token, secret, apiKey, authorization

### What Gets Sent

**Safe to send:**
- Error types and messages
- Stack traces (sanitized)
- URLs (without sensitive params)
- Platform information
- User ID (if authenticated)
- Session ID (anonymous)
- Viewport size, network status

**Never sent:**
- Passwords
- Authentication tokens
- API keys
- Email addresses
- Sensitive form data
- localStorage or sessionStorage contents

## Offline Behavior

When the application goes offline:

1. Errors are queued in localStorage (max 100 errors)
2. Queue is automatically processed when connection restored
3. Queued errors are retried up to 3 times
4. Queue persists across page refreshes

## Rate Limiting

If the API returns a 429 (Too Many Requests) status:

1. Error is automatically queued
2. Retry happens when queue is next processed
3. Prevents flooding the backend with errors

## Deduplication

To prevent spam from repeated errors:

1. Each error gets a fingerprint based on type + message + URL
2. Duplicate errors within 60 seconds are ignored
3. Only unique errors are reported
4. Fingerprints automatically cleaned up after expiry

## Testing Error Reporting

### In Development

Error reporting is **disabled** in development mode. Errors are only logged to console.

### In Production

Error reporting is **enabled** only in production environments:
- Not on `localhost`
- Not on `dev.*` domains
- Not on `staging.*` domains

### Testing Locally

To test error reporting locally:

1. Manually call the service:
```typescript
this.errorReportingService.reportError(
  new Error('Test error'),
  { test: true }
);
```

2. Check browser console for "Error reporting: offline mode" or success

3. Verify localStorage `error_queue` if offline

## Troubleshooting

### Errors Not Being Reported

**Check:**
1. Is `environment.production` = true?
2. Is `environment.enableErrorReporting` = true?
3. Are you on a production domain (not localhost/dev/staging)?
4. Check browser console for error reporting messages

### Queue Growing Large

**Solutions:**
- Check if backend API is returning 429 (rate limiting)
- Verify internet connection is stable
- Check if errors are being deduplicated properly

### Sensitive Data in Reports

**If you see sensitive data:**
1. Update sanitization patterns in `removeSensitiveData()`
2. Add sensitive keys to `sanitizeContext()` list
3. Test with unit tests to verify sanitization

## API Integration

The service expects a backend endpoint:

**POST** `/api/v1/errors`

**Request**: JSON body matching `ClientErrorDto`  
**Response**: 
- `201 Created` - Success
- `400 Bad Request` - Validation error
- `413 Payload Too Large` - Payload too large
- `429 Too Many Requests` - Rate limited (error queued)
- `500 Internal Server Error` - Server error

See `api/prd/component.design.md` for complete API specification.

## Performance Impact

- **Error Capture**: < 1ms overhead
- **Error Reporting**: Async, non-blocking
- **Storage**: Uses localStorage (max 100 errors × ~2KB = ~200KB)
- **Network**: POST requests only for unique errors

## Best Practices

1. **Don't throw errors unnecessarily** - Only report real issues
2. **Add context** - Include component name and action in context
3. **Handle errors gracefully** - Show user-friendly messages
4. **Use error boundaries** - Prevent entire app crashes
5. **Monitor production** - Review reported errors regularly

## Examples

### Example 1: Form Validation Error

```typescript
try {
  await this.saveForm();
} catch (error) {
  this.errorReportingService.reportError(error as Error, {
    component: 'ProfileForm',
    action: 'save',
    formValid: this.form.valid,
    formValues: this.getSafeFormValues() // Don't include passwords!
  });
}
```

### Example 2: API Call Error

```typescript
this.http.get('/api/data').subscribe({
  error: (error) => {
    this.errorReportingService.reportError(error, {
      component: 'DataService',
      endpoint: '/api/data',
      method: 'GET'
    });
  }
});
```

### Example 3: Component Error Boundary

```typescript
<div *appErrorBoundary="componentErrorTemplate">
  <app-complex-widget [data]="widgetData"></app-complex-widget>
</div>

<ng-template #componentErrorTemplate>
  <app-error-fallback
    [title]="'Widget Error'"
    [message]="'Unable to load widget'"
    [showRetry]="true"
    (retry)="reloadWidget()">
  </app-error-fallback>
</ng-template>
```

## Related Files

- **Service**: `src/app/core/services/error-reporting.service.ts`
- **Models**: `src/app/core/models/client-error-report.model.ts`
- **Global Handler**: `src/app/core/error-handlers/global-error-handler.ts`
- **Error Interceptor**: `src/app/core/interceptors/error.interceptor.ts`
- **Components**: `src/app/shared/components/error-fallback/`, `critical-error-recovery/`
- **Directive**: `src/app/shared/directives/error-boundary.directive.ts`
- **Tests**: `*.spec.ts` files alongside each implementation
- **E2E Tests**: `e2e/error-reporting.spec.ts`

## Support

For issues or questions about error reporting:
1. Check this documentation
2. Review unit tests for usage examples
3. Check design document: `web/prd/component.design.md#error-monitoring-and-reporting`
4. Review API contract: `api/prd/component.design.md#client-error-monitoring-endpoints`


