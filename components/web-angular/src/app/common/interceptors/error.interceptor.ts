import { HttpInterceptorFn, HttpErrorResponse } from '@angular/common/http';
import { inject, Injector } from '@angular/core';
import { throwError } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { ErrorHandlerRegistryService } from '../services/error-handler-registry.service';
import { ModuleHttpErrorRegistryService } from '../services/module-http-error-registry.service';
import { I18nService } from '../i18n';

/**
 * Global error interceptor that handles HTTP errors
 * 
 * Features:
 * - Module-agnostic error handling via registry pattern
 * - Automatic error notifications (with module-specific overrides)
 * - Translation support for error messages
 * - Server error (5xx) reporting to SRE monitoring
 * - Custom error message resolvers per module
 * 
 * Modules can customize behavior by registering handlers:
 * @example
 * // In module initialization (e.g., auth.module.ts or app.config.ts)
 * const errorRegistry = inject(ErrorHandlerRegistryService);
 * errorRegistry.registerHandler({
 *   urlPattern: /\/auth\//,
 *   suppressNotification: true,
 *   messageResolver: (error) => customAuthErrorHandler(error)
 * });
 */
export const errorInterceptor: HttpInterceptorFn = (req, next) => {
  const injector = inject(Injector);
  const errorRegistry = inject(ErrorHandlerRegistryService);
  const i18nService = inject(I18nService);

  return next(req).pipe(
    catchError((error: HttpErrorResponse) => {
      // Check if module has registered custom error handling for this URL
      const shouldSuppress = errorRegistry.shouldSuppressNotification(req.url);
      
      if (!shouldSuppress) {
        // Try to get custom error message from registered handler
        let errorMessage = errorRegistry.getCustomErrorMessage(req.url, error);
        
        // If no custom message, use default error extraction logic
        if (!errorMessage) {
          errorMessage = extractErrorMessage(error, errorRegistry, i18nService);
        }

        if (errorMessage) {
          ModuleHttpErrorRegistryService.notify(injector, errorMessage);
        }
      }

      // Report server errors (5xx) to SRE monitoring
      if (error.status >= 500) {
        ModuleHttpErrorRegistryService.reportServerError(injector, error, {
          url: req.url,
          method: req.method,
          statusCode: error.status,
          responseBody: error.error
        });
      }
      
      return throwError(() => error);
    })
  );
};

/**
 * Extract error message from HTTP error response
 * Supports:
 * - Registered error code mappings with translation
 * - Client-side errors (ErrorEvent)
 * - Server-side error messages
 * - Default fallback messages
 */
function extractErrorMessage(
  error: HttpErrorResponse,
  errorRegistry: ErrorHandlerRegistryService,
  i18nService: I18nService
): string {
  // Client-side error (network issue, etc.)
  if (error.error instanceof ErrorEvent) {
    return error.error.message;
  }

  // Try to get translated message from error code mapping
  const codeMapping = errorRegistry.getErrorMessageKey(error.status);
  if (codeMapping) {
    const translated = i18nService.t(codeMapping.messageKey);
    // If translation exists and is different from the key, use it
    if (translated && translated !== codeMapping.messageKey) {
      return translated;
    }
    // Otherwise use fallback if provided
    if (codeMapping.fallbackMessage) {
      return codeMapping.fallbackMessage;
    }
  }

  // Try to extract error code from response body
  const errorCode = error.error?.error?.code;
  if (errorCode) {
    const errorCodeMapping = errorRegistry.getErrorMessageKey(errorCode);
    if (errorCodeMapping) {
      const translated = i18nService.t(errorCodeMapping.messageKey);
      if (translated && translated !== errorCodeMapping.messageKey) {
        return translated;
      }
      if (errorCodeMapping.fallbackMessage) {
        return errorCodeMapping.fallbackMessage;
      }
    }
  }

  // Server-side error message from response
  if (error.error?.error?.message) {
    return error.error.error.message;
  }

  // Default fallback
  return i18nService.t('errors.generic', {
    status: error.status,
    statusText: error.statusText
  }) || `Error ${error.status}: ${error.statusText}`;
}

