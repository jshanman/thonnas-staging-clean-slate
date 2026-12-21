import { Injectable } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';

/**
 * Configuration for custom error handling behavior for specific endpoints or patterns
 */
export interface ErrorHandlerConfig {
  /**
   * Pattern to match against request URLs (can be string match or regex)
   */
  urlPattern: string | RegExp;
  
  /**
   * Whether to suppress automatic error notifications for this endpoint
   * @default false
   */
  suppressNotification?: boolean;
  
  /**
   * Custom error message resolver function
   * If provided, this will be used instead of the default error message extraction
   */
  messageResolver?: (error: HttpErrorResponse) => string | null;
  
  /**
   * Priority for handler matching (higher numbers = higher priority)
   * Use this when multiple patterns might match the same URL
   * @default 0
   */
  priority?: number;
}

/**
 * Mapping of HTTP error codes to translatable error messages
 */
export interface ErrorCodeMapping {
  /**
   * HTTP status code or error code string
   */
  code: number | string;
  
  /**
   * Translation key for the error message
   */
  messageKey: string;
  
  /**
   * Optional fallback message if translation is not available
   */
  fallbackMessage?: string;
}

/**
 * Registry service for module-specific error handling configurations
 * Allows modules to register custom error handling behavior without modifying the interceptor
 */
@Injectable({
  providedIn: 'root'
})
export class ErrorHandlerRegistryService {
  private handlers: ErrorHandlerConfig[] = [];
  private errorCodeMappings: Map<number | string, { messageKey: string; fallbackMessage?: string }> = new Map();

  /**
   * Register a custom error handler for specific URL patterns
   * 
   * @example
   * // In auth module initialization
   * errorRegistry.registerHandler({
   *   urlPattern: /\/auth\//,
   *   suppressNotification: true,
   *   messageResolver: (error) => {
   *     // Custom auth error handling
   *     return null; // Auth service handles the notification
   *   }
   * });
   * 
   * @example
   * // Allow notifications for specific auth endpoint
   * errorRegistry.registerHandler({
   *   urlPattern: '/auth/change-password',
   *   suppressNotification: false,
   *   priority: 10 // Higher priority than general auth handler
   * });
   */
  registerHandler(config: ErrorHandlerConfig): void {
    this.handlers.push(config);
    // Sort by priority (highest first)
    this.handlers.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  }

  /**
   * Register error code to message mappings for translation
   * 
   * @example
   * // In a module initialization
   * errorRegistry.registerErrorCodeMapping({
   *   code: 401,
   *   messageKey: 'errors.unauthorized',
   *   fallbackMessage: 'Unauthorized access'
   * });
   * 
   * errorRegistry.registerErrorCodeMapping({
   *   code: 'VALIDATION_ERROR',
   *   messageKey: 'errors.validation',
   *   fallbackMessage: 'Validation failed'
   * });
   */
  registerErrorCodeMapping(mapping: ErrorCodeMapping): void {
    const value: { messageKey: string; fallbackMessage?: string } = {
      messageKey: mapping.messageKey
    };
    if (mapping.fallbackMessage !== undefined) {
      value.fallbackMessage = mapping.fallbackMessage;
    }
    this.errorCodeMappings.set(mapping.code, value);
  }

  /**
   * Register multiple error code mappings at once
   */
  registerErrorCodeMappings(mappings: ErrorCodeMapping[]): void {
    mappings.forEach(mapping => this.registerErrorCodeMapping(mapping));
  }

  /**
   * Find the matching handler configuration for a given URL
   * Returns the highest priority handler that matches the URL
   */
  findHandler(url: string): ErrorHandlerConfig | null {
    for (const handler of this.handlers) {
      if (this.matchesPattern(url, handler.urlPattern)) {
        return handler;
      }
    }
    return null;
  }

  /**
   * Get the translation key for an error code
   * Returns null if no mapping is registered for the code
   */
  getErrorMessageKey(code: number | string): { messageKey: string; fallbackMessage?: string } | null {
    return this.errorCodeMappings.get(code) || null;
  }

  /**
   * Check if a URL should suppress automatic notifications based on registered handlers
   */
  shouldSuppressNotification(url: string): boolean {
    const handler = this.findHandler(url);
    return handler?.suppressNotification ?? false;
  }

  /**
   * Get custom error message from registered handler
   * Returns null if no custom message resolver is found or if resolver returns null
   */
  getCustomErrorMessage(url: string, error: HttpErrorResponse): string | null {
    const handler = this.findHandler(url);
    if (handler?.messageResolver) {
      return handler.messageResolver(error);
    }
    return null;
  }

  /**
   * Clear all registered handlers and mappings
   * Useful for testing
   */
  clear(): void {
    this.handlers = [];
    this.errorCodeMappings.clear();
  }

  private matchesPattern(url: string, pattern: string | RegExp): boolean {
    if (typeof pattern === 'string') {
      return url.includes(pattern);
    }
    return pattern.test(url);
  }
}


