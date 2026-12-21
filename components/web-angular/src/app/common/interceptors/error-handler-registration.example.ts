/**
 * Example: How to Register Custom Error Handling in Modules
 * 
 * This file demonstrates how modules can register custom error handling behavior
 * with the ErrorHandlerRegistryService to customize the global error interceptor.
 * 
 * Place registration logic in your module initialization or app.config.ts
 */

import { ErrorHandlerRegistryService } from '../services/error-handler-registry.service';
import { HttpErrorResponse } from '@angular/common/http';
import { inject } from '@angular/core';

/**
 * Example 1: Auth Module Error Handling
 * 
 * Auth module handles its own error notifications for most auth endpoints,
 * except for change-password which should show error notifications.
 */
export function registerAuthModuleErrorHandling() {
  const errorRegistry = inject(ErrorHandlerRegistryService);

  // Suppress notifications for general auth endpoints (auth service handles them)
  errorRegistry.registerHandler({
    urlPattern: /\/auth\//,
    suppressNotification: true,
    priority: 1 // Lower priority
  });

  // Allow notifications for change-password (higher priority, more specific)
  errorRegistry.registerHandler({
    urlPattern: '/auth/change-password',
    suppressNotification: false,
    priority: 10 // Higher priority wins
  });

  // Register common auth error code mappings
  errorRegistry.registerErrorCodeMappings([
    {
      code: 401,
      messageKey: 'errors.auth.unauthorized',
      fallbackMessage: 'Unauthorized access'
    },
    {
      code: 403,
      messageKey: 'errors.auth.forbidden',
      fallbackMessage: 'Access forbidden'
    },
    {
      code: 'INVALID_CREDENTIALS',
      messageKey: 'errors.auth.invalid_credentials',
      fallbackMessage: 'Invalid email or password'
    },
    {
      code: 'TOKEN_EXPIRED',
      messageKey: 'errors.auth.token_expired',
      fallbackMessage: 'Your session has expired'
    },
    {
      code: 'EMAIL_ALREADY_EXISTS',
      messageKey: 'errors.auth.email_exists',
      fallbackMessage: 'This email is already registered'
    }
  ]);
}

/**
 * Example 2: User Module Error Handling
 * 
 * User module shows all error notifications and provides custom error messages
 * for specific operations.
 */
export function registerUserModuleErrorHandling() {
  const errorRegistry = inject(ErrorHandlerRegistryService);

  // Custom error message resolver for user profile updates
  errorRegistry.registerHandler({
    urlPattern: '/users/profile',
    suppressNotification: false,
    messageResolver: (error: HttpErrorResponse) => {
      if (error.status === 409) {
        return 'errors.users.profile_conflict'; // Translation key
      }
      return null; // Use default error message extraction
    }
  });

  // Register user-specific error codes
  errorRegistry.registerErrorCodeMappings([
    {
      code: 'PROFILE_UPDATE_FAILED',
      messageKey: 'errors.users.profile_update_failed',
      fallbackMessage: 'Failed to update profile'
    },
    {
      code: 'AVATAR_TOO_LARGE',
      messageKey: 'errors.users.avatar_too_large',
      fallbackMessage: 'Avatar image is too large (max 5MB)'
    }
  ]);
}

/**
 * Example 3: Payment Module Error Handling
 * 
 * Payment module has complex error handling with custom messages
 * and translation support for various payment error scenarios.
 */
export function registerPaymentModuleErrorHandling() {
  const errorRegistry = inject(ErrorHandlerRegistryService);

  // Custom error resolver for payment endpoints
  errorRegistry.registerHandler({
    urlPattern: /\/payments\//,
    suppressNotification: false,
    messageResolver: (error: HttpErrorResponse) => {
      const errorCode = error.error?.error?.code;
      
      // Handle payment-specific error codes with custom logic
      switch (errorCode) {
        case 'INSUFFICIENT_FUNDS':
          return 'errors.payment.insufficient_funds';
        case 'CARD_DECLINED':
          return 'errors.payment.card_declined';
        case 'PAYMENT_TIMEOUT':
          return 'errors.payment.timeout';
        default:
          return null; // Use default error handling
      }
    }
  });

  // Register payment error codes
  errorRegistry.registerErrorCodeMappings([
    {
      code: 'INSUFFICIENT_FUNDS',
      messageKey: 'errors.payment.insufficient_funds',
      fallbackMessage: 'Insufficient funds in account'
    },
    {
      code: 'CARD_DECLINED',
      messageKey: 'errors.payment.card_declined',
      fallbackMessage: 'Your card was declined'
    },
    {
      code: 'PAYMENT_TIMEOUT',
      messageKey: 'errors.payment.timeout',
      fallbackMessage: 'Payment processing timed out'
    },
    {
      code: 422,
      messageKey: 'errors.payment.validation_failed',
      fallbackMessage: 'Payment validation failed'
    }
  ]);
}

/**
 * Example 4: Generic API Module Error Handling
 * 
 * Register common HTTP error codes that apply to all endpoints.
 */
export function registerCommonErrorHandling() {
  const errorRegistry = inject(ErrorHandlerRegistryService);

  // Register common HTTP status codes with translations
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
    },
    {
      code: 500,
      messageKey: 'errors.http.server_error',
      fallbackMessage: 'Internal server error'
    },
    {
      code: 503,
      messageKey: 'errors.http.service_unavailable',
      fallbackMessage: 'Service temporarily unavailable'
    }
  ]);
}

/**
 * Example 5: How to Register in app.config.ts
 * 
 * This is where you would typically register all module error handlers
 * during application initialization.
 */
export function setupErrorHandling() {
  // Register in order of specificity (most specific last for higher priority)
  registerCommonErrorHandling();
  registerAuthModuleErrorHandling();
  registerUserModuleErrorHandling();
  registerPaymentModuleErrorHandling();
}

// Usage in app.config.ts:
// export const appConfig: ApplicationConfig = {
//   providers: [
//     provideHttpClient(withInterceptors([errorInterceptor, ...])),
//     {
//       provide: APP_INITIALIZER,
//       useFactory: () => () => setupErrorHandling(),
//       multi: true,
//       deps: [ErrorHandlerRegistryService]
//     }
//   ]
// };


