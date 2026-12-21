import { Test, TestingModule } from '@nestjs/testing';
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { OwnerGuard } from './owner.guard';

describe('OwnerGuard', () => {
  let guard: OwnerGuard;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [OwnerGuard],
    }).compile();

    guard = module.get<OwnerGuard>(OwnerGuard);
  });

  it('should be defined', () => {
    expect(guard).toBeDefined();
  });

  describe('canActivate', () => {
    it('should allow access when user owns the resource', () => {
      const userId = 'user-123';
      const mockContext = createMockExecutionContext({
        user: {
          userId,
          email: 'user@example.com',
          roles: ['user'],
        },
        params: { id: userId },
      });

      expect(guard.canActivate(mockContext)).toBe(true);
    });

    it('should deny access when user does not own the resource', () => {
      const mockContext = createMockExecutionContext({
        user: {
          userId: 'user-123',
          email: 'user@example.com',
          roles: ['user'],
        },
        params: { id: 'other-user-456' },
      });

      expect(() => guard.canActivate(mockContext)).toThrow(ForbiddenException);
      expect(() => guard.canActivate(mockContext)).toThrow('You can only access your own resources');
    });

    it('should deny access when user is not authenticated', () => {
      const mockContext = createMockExecutionContext({
        user: null,
        params: { id: 'user-123' },
      });

      expect(() => guard.canActivate(mockContext)).toThrow(ForbiddenException);
      expect(() => guard.canActivate(mockContext)).toThrow('Authentication required');
    });

    it('should deny access when user is undefined', () => {
      const mockContext = createMockExecutionContext({
        user: undefined,
        params: { id: 'user-123' },
      });

      expect(() => guard.canActivate(mockContext)).toThrow(ForbiddenException);
      expect(() => guard.canActivate(mockContext)).toThrow('Authentication required');
    });

    it('should deny access when resource ID is missing', () => {
      const mockContext = createMockExecutionContext({
        user: {
          userId: 'user-123',
          email: 'user@example.com',
          roles: ['user'],
        },
        params: {},
      });

      expect(() => guard.canActivate(mockContext)).toThrow(ForbiddenException);
      expect(() => guard.canActivate(mockContext)).toThrow('Resource ID not found in request');
    });

    it('should deny access when resource ID is undefined', () => {
      const mockContext = createMockExecutionContext({
        user: {
          userId: 'user-123',
          email: 'user@example.com',
          roles: ['user'],
        },
        params: { id: undefined },
      });

      expect(() => guard.canActivate(mockContext)).toThrow(ForbiddenException);
      expect(() => guard.canActivate(mockContext)).toThrow('Resource ID not found in request');
    });

    it('should deny access when resource ID is null', () => {
      const mockContext = createMockExecutionContext({
        user: {
          userId: 'user-123',
          email: 'user@example.com',
          roles: ['user'],
        },
        params: { id: null },
      });

      expect(() => guard.canActivate(mockContext)).toThrow(ForbiddenException);
      expect(() => guard.canActivate(mockContext)).toThrow('Resource ID not found in request');
    });

    it('should deny access when resource ID is empty string', () => {
      const mockContext = createMockExecutionContext({
        user: {
          userId: 'user-123',
          email: 'user@example.com',
          roles: ['user'],
        },
        params: { id: '' },
      });

      expect(() => guard.canActivate(mockContext)).toThrow(ForbiddenException);
      expect(() => guard.canActivate(mockContext)).toThrow('Resource ID not found in request');
    });

    it('should work with different user ID formats', () => {
      const testCases = [
        'user-123',
        '507f1f77bcf86cd799439011', // MongoDB ObjectId
        'uuid-v4-format',
        '12345',
      ];

      testCases.forEach((userId) => {
        const mockContext = createMockExecutionContext({
          user: {
            userId,
            email: 'user@example.com',
            roles: ['user'],
          },
          params: { id: userId },
        });

        expect(guard.canActivate(mockContext)).toBe(true);
      });
    });

    it('should be case-sensitive when comparing IDs', () => {
      const mockContext = createMockExecutionContext({
        user: {
          userId: 'User-123',
          email: 'user@example.com',
          roles: ['user'],
        },
        params: { id: 'user-123' }, // Different case
      });

      expect(() => guard.canActivate(mockContext)).toThrow(ForbiddenException);
      expect(() => guard.canActivate(mockContext)).toThrow('You can only access your own resources');
    });

    it('should not allow access based on roles alone', () => {
      const mockContext = createMockExecutionContext({
        user: {
          userId: 'admin-123',
          email: 'admin@example.com',
          roles: ['admin'], // Even admins can't bypass ownership
        },
        params: { id: 'user-456' },
      });

      expect(() => guard.canActivate(mockContext)).toThrow(ForbiddenException);
      expect(() => guard.canActivate(mockContext)).toThrow('You can only access your own resources');
    });
  });
});

interface MockRequest {
  user?: any;
  params?: any;
}

function createMockExecutionContext(request: MockRequest): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({
        user: request.user,
        params: request.params || {},
      }),
    }),
    getHandler: () => ({}),
    getClass: () => ({}),
  } as ExecutionContext;
}


