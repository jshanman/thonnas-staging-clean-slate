import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { ErrorHandlerRegistryService } from './error-handler-registry.service';

describe('ErrorHandlerRegistryService', () => {
  let service: ErrorHandlerRegistryService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [ErrorHandlerRegistryService]
    });
    service = TestBed.inject(ErrorHandlerRegistryService);
  });

  afterEach(() => {
    service.clear();
  });

  describe('Handler Registration', () => {
    it('should register a handler with string pattern', () => {
      service.registerHandler({
        urlPattern: '/auth/',
        suppressNotification: true
      });

      expect(service.shouldSuppressNotification('/api/auth/login')).toBe(true);
      expect(service.shouldSuppressNotification('/api/users/list')).toBe(false);
    });

    it('should register a handler with regex pattern', () => {
      service.registerHandler({
        urlPattern: /\/auth\//,
        suppressNotification: true
      });

      expect(service.shouldSuppressNotification('/api/auth/login')).toBe(true);
      expect(service.shouldSuppressNotification('/api/users/list')).toBe(false);
    });

    it('should prioritize handlers by priority value', () => {
      service.registerHandler({
        urlPattern: '/auth/',
        suppressNotification: true,
        priority: 1
      });

      service.registerHandler({
        urlPattern: '/auth/change-password',
        suppressNotification: false,
        priority: 10
      });

      // Higher priority handler should match first
      expect(service.shouldSuppressNotification('/api/auth/change-password')).toBe(false);
      expect(service.shouldSuppressNotification('/api/auth/login')).toBe(true);
    });

    it('should handle handlers without priority (default 0)', () => {
      service.registerHandler({
        urlPattern: '/auth/',
        suppressNotification: true
      });

      service.registerHandler({
        urlPattern: '/auth/special',
        suppressNotification: false,
        priority: 5
      });

      expect(service.shouldSuppressNotification('/api/auth/special')).toBe(false);
      expect(service.shouldSuppressNotification('/api/auth/login')).toBe(true);
    });
  });

  describe('Custom Message Resolver', () => {
    it('should use custom message resolver when provided', () => {
      const mockError = {
        status: 401,
        error: { message: 'Custom auth error' }
      } as HttpErrorResponse;

      service.registerHandler({
        urlPattern: '/auth/',
        messageResolver: (error) => {
          if (error.status === 401) {
            return 'Custom unauthorized message';
          }
          return null;
        }
      });

      const message = service.getCustomErrorMessage('/api/auth/login', mockError);
      expect(message).toBe('Custom unauthorized message');
    });

    it('should return null when no custom resolver is found', () => {
      const mockError = { status: 500 } as HttpErrorResponse;
      const message = service.getCustomErrorMessage('/api/users/list', mockError);
      expect(message).toBeNull();
    });

    it('should return null when resolver returns null', () => {
      const mockError = { status: 500 } as HttpErrorResponse;

      service.registerHandler({
        urlPattern: '/auth/',
        messageResolver: () => null
      });

      const message = service.getCustomErrorMessage('/api/auth/login', mockError);
      expect(message).toBeNull();
    });
  });

  describe('Error Code Mappings', () => {
    it('should register error code mapping for numeric codes', () => {
      service.registerErrorCodeMapping({
        code: 401,
        messageKey: 'errors.unauthorized',
        fallbackMessage: 'Unauthorized access'
      });

      const mapping = service.getErrorMessageKey(401);
      expect(mapping).toEqual({
        messageKey: 'errors.unauthorized',
        fallbackMessage: 'Unauthorized access'
      });
    });

    it('should register error code mapping for string codes', () => {
      service.registerErrorCodeMapping({
        code: 'VALIDATION_ERROR',
        messageKey: 'errors.validation',
        fallbackMessage: 'Validation failed'
      });

      const mapping = service.getErrorMessageKey('VALIDATION_ERROR');
      expect(mapping).toEqual({
        messageKey: 'errors.validation',
        fallbackMessage: 'Validation failed'
      });
    });

    it('should register multiple mappings at once', () => {
      service.registerErrorCodeMappings([
        { code: 400, messageKey: 'errors.bad_request' },
        { code: 404, messageKey: 'errors.not_found' },
        { code: 500, messageKey: 'errors.server_error' }
      ]);

      expect(service.getErrorMessageKey(400)).toEqual({ messageKey: 'errors.bad_request' });
      expect(service.getErrorMessageKey(404)).toEqual({ messageKey: 'errors.not_found' });
      expect(service.getErrorMessageKey(500)).toEqual({ messageKey: 'errors.server_error' });
    });

    it('should return null for unmapped error codes', () => {
      const mapping = service.getErrorMessageKey(999);
      expect(mapping).toBeNull();
    });

    it('should handle mapping without fallback message', () => {
      service.registerErrorCodeMapping({
        code: 403,
        messageKey: 'errors.forbidden'
      });

      const mapping = service.getErrorMessageKey(403);
      expect(mapping).toEqual({
        messageKey: 'errors.forbidden'
      });
    });
  });

  describe('Clear Method', () => {
    it('should clear all handlers and mappings', () => {
      service.registerHandler({
        urlPattern: '/auth/',
        suppressNotification: true
      });

      service.registerErrorCodeMapping({
        code: 401,
        messageKey: 'errors.unauthorized'
      });

      service.clear();

      expect(service.shouldSuppressNotification('/api/auth/login')).toBe(false);
      expect(service.getErrorMessageKey(401)).toBeNull();
    });
  });

  describe('Edge Cases', () => {
    it('should handle multiple handlers matching the same URL', () => {
      service.registerHandler({
        urlPattern: '/api/',
        suppressNotification: true,
        priority: 1
      });

      service.registerHandler({
        urlPattern: '/api/auth/',
        suppressNotification: false,
        priority: 5
      });

      // Higher priority should win
      expect(service.shouldSuppressNotification('/api/auth/login')).toBe(false);
    });

    it('should handle empty URL', () => {
      service.registerHandler({
        urlPattern: '/auth/',
        suppressNotification: true
      });

      expect(service.shouldSuppressNotification('')).toBe(false);
    });

    it('should handle complex regex patterns', () => {
      service.registerHandler({
        urlPattern: /^\/api\/auth\/(?!change-password).*/,
        suppressNotification: true
      });

      expect(service.shouldSuppressNotification('/api/auth/login')).toBe(true);
      expect(service.shouldSuppressNotification('/api/auth/register')).toBe(true);
      expect(service.shouldSuppressNotification('/api/auth/change-password')).toBe(false);
    });
  });
});


