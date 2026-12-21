/**
 * Common HTTP Error Handler Initializer
 * 
 * This service uses Angular's providedIn: 'root' pattern to automatically
 * register common HTTP error code mappings during app startup.
 * 
 * No manual registration needed - Angular handles everything!
 */

import { Injectable } from '@angular/core';
import { ErrorHandlerRegistryService } from '../services/error-handler-registry.service';

@Injectable({
  providedIn: 'root'
})
export class CommonErrorHandlerInitializer {
  constructor(private errorRegistry: ErrorHandlerRegistryService) {
    this.initializeCommonErrorHandling();
  }

  private initializeCommonErrorHandling(): void {
    // Register common HTTP status codes with translations
    // These have default priority (0) and can be overridden by module-specific handlers
    this.errorRegistry.registerErrorCodeMappings([
      // Client Errors (4xx)
      {
        code: 400,
        messageKey: 'errors.http.bad_request',
        fallbackMessage: 'Invalid request. Please check your input.',
      },
      {
        code: 404,
        messageKey: 'errors.http.not_found',
        fallbackMessage: 'The requested resource was not found.',
      },
      {
        code: 405,
        messageKey: 'errors.http.method_not_allowed',
        fallbackMessage: 'This operation is not allowed.',
      },
      {
        code: 408,
        messageKey: 'errors.http.request_timeout',
        fallbackMessage: 'The request timed out. Please try again.',
      },
      {
        code: 409,
        messageKey: 'errors.http.conflict',
        fallbackMessage: 'This operation conflicts with the current state.',
      },
      {
        code: 422,
        messageKey: 'errors.http.unprocessable_entity',
        fallbackMessage: 'The data could not be processed. Please check your input.',
      },
      {
        code: 429,
        messageKey: 'errors.http.too_many_requests',
        fallbackMessage: 'Too many requests. Please try again later.',
      },

      // Server Errors (5xx)
      {
        code: 500,
        messageKey: 'errors.http.server_error',
        fallbackMessage: 'A server error occurred. Please try again later.',
      },
      {
        code: 502,
        messageKey: 'errors.http.bad_gateway',
        fallbackMessage: 'Service temporarily unavailable. Please try again later.',
      },
      {
        code: 503,
        messageKey: 'errors.http.service_unavailable',
        fallbackMessage: 'Service temporarily unavailable. Please try again later.',
      },
      {
        code: 504,
        messageKey: 'errors.http.gateway_timeout',
        fallbackMessage: 'The service took too long to respond. Please try again.',
      },

      // Network Errors
      {
        code: 0,
        messageKey: 'errors.http.network_error',
        fallbackMessage: 'Network error. Please check your internet connection.',
      },
    ]);
  }
}

/**
 * ✅ This service auto-registers when Angular starts
 * 
 * No imports needed in app.config.ts!
 * Angular's DI system handles instantiation automatically.
 */


