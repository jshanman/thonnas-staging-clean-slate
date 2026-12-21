/**
 * Auth Module Error Handler Initializer
 * 
 * This service uses Angular's providedIn: 'root' pattern to automatically
 * register error handling when the module is loaded. No manual registration needed!
 * 
 * How it works:
 * - Service is marked with providedIn: 'root'
 * - Angular automatically instantiates it during app startup
 * - Constructor runs and registers error handlers
 * - No imports needed in app.config.ts!
 * 
 * This is the Angular way for autonomous module initialization.
 */

import { Injectable } from '@angular/core';
import { ErrorHandlerRegistryService } from '../../../common/services/error-handler-registry.service';

@Injectable({
  providedIn: 'root'
})
export class AuthErrorHandlerInitializer {
  constructor(private errorRegistry: ErrorHandlerRegistryService) {
    this.initializeErrorHandling();
  }

  private initializeErrorHandling(): void {
    // Suppress automatic notifications for general auth endpoints
    // Auth service handles error notifications for login, register, forgot-password, reset-password
    this.errorRegistry.registerHandler({
      urlPattern: /\/auth\//,
      suppressNotification: true,
      priority: 1, // Lower priority (general pattern)
    });

    // EXCEPTION: Allow automatic notifications for change-password
    // This endpoint needs error notifications to be shown automatically
    this.errorRegistry.registerHandler({
      urlPattern: '/auth/change-password',
      suppressNotification: false,
      priority: 10, // Higher priority (more specific pattern wins)
    });

    // Register auth-specific error code mappings
    this.errorRegistry.registerErrorCodeMappings([
      // HTTP Status Codes
      {
        code: 401,
        messageKey: 'errors.auth.unauthorized',
        fallbackMessage: 'Unauthorized access. Please log in.',
      },
      {
        code: 403,
        messageKey: 'errors.auth.forbidden',
        fallbackMessage: 'You do not have permission to access this resource.',
      },

      // Custom Error Codes (from API response body)
      {
        code: 'INVALID_CREDENTIALS',
        messageKey: 'errors.auth.invalid_credentials',
        fallbackMessage: 'Invalid email or password.',
      },
      {
        code: 'TOKEN_EXPIRED',
        messageKey: 'errors.auth.token_expired',
        fallbackMessage: 'Your session has expired. Please log in again.',
      },
      {
        code: 'EMAIL_ALREADY_EXISTS',
        messageKey: 'errors.auth.email_already_exists',
        fallbackMessage: 'This email address is already registered.',
      },
      {
        code: 'INVALID_TOKEN',
        messageKey: 'errors.auth.invalid_token',
        fallbackMessage: 'Invalid or expired token. Please request a new one.',
      },
      {
        code: 'WEAK_PASSWORD',
        messageKey: 'errors.auth.weak_password',
        fallbackMessage: 'Password does not meet security requirements.',
      },
      {
        code: 'PASSWORD_MISMATCH',
        messageKey: 'errors.auth.password_mismatch',
        fallbackMessage: 'Current password is incorrect.',
      },
      {
        code: 'SAME_PASSWORD',
        messageKey: 'errors.auth.same_password',
        fallbackMessage: 'New password must be different from current password.',
      },
      {
        code: 'ACCOUNT_LOCKED',
        messageKey: 'errors.auth.account_locked',
        fallbackMessage: 'Your account has been locked. Please contact support.',
      },
      {
        code: 'EMAIL_NOT_VERIFIED',
        messageKey: 'errors.auth.email_not_verified',
        fallbackMessage: 'Please verify your email address before logging in.',
      },
    ]);
  }
}

/**
 * ✅ Benefits of providedIn: 'root' Pattern:
 * 
 * 1. **Zero Configuration**: No imports needed in app.config.ts
 * 2. **Automatic Initialization**: Angular instantiates service automatically
 * 3. **Truly Autonomous**: Module just needs to exist in the codebase
 * 4. **Tree-Shakeable**: Unused modules are removed from production bundle
 * 5. **Angular Standard**: Uses built-in Angular DI patterns
 * 
 * 🎯 To Add a New Module:
 * 
 * 1. Create module folder: modules/your-module/
 * 2. Create initializer: modules/your-module/error-handler.initializer.ts
 * 3. Mark with @Injectable({ providedIn: 'root' })
 * 4. Register error handlers in constructor
 * 5. Done! No changes needed anywhere else.
 * 
 * The module will automatically register itself when Angular starts.
 * 
 * 📚 Translation Keys:
 * 
 * Add these to assets/i18n/en.json:
 * {
 *   "errors": {
 *     "auth": {
 *       "unauthorized": "Unauthorized access. Please log in.",
 *       "forbidden": "You do not have permission to access this resource.",
 *       "invalid_credentials": "Invalid email or password.",
 *       "token_expired": "Your session has expired. Please log in again.",
 *       "email_already_exists": "This email address is already registered.",
 *       "invalid_token": "Invalid or expired token. Please request a new one.",
 *       "weak_password": "Password does not meet security requirements.",
 *       "password_mismatch": "Current password is incorrect.",
 *       "same_password": "New password must be different from current password.",
 *       "account_locked": "Your account has been locked. Please contact support.",
 *       "email_not_verified": "Please verify your email address before logging in."
 *     }
 *   }
 * }
 */


