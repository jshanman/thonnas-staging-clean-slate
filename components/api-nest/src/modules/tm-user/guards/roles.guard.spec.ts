import { Test, TestingModule } from '@nestjs/testing';
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from './roles.guard';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';

describe('RolesGuard', () => {
  let guard: RolesGuard;
  let reflector: Reflector;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RolesGuard,
        {
          provide: Reflector,
          useValue: {
            getAllAndOverride: jest.fn(),
          },
        },
      ],
    }).compile();

    guard = module.get<RolesGuard>(RolesGuard);
    reflector = module.get<Reflector>(Reflector);
  });

  it('should be defined', () => {
    expect(guard).toBeDefined();
  });

  describe('canActivate', () => {
    it('should allow access when no roles are required', () => {
      const mockContext = createMockExecutionContext({
        userId: 'user-id',
        email: 'user@example.com',
        roles: ['user'],
      });

      jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(undefined);

      expect(guard.canActivate(mockContext)).toBe(true);
    });

    it('should allow access when user has required role', () => {
      const mockContext = createMockExecutionContext({
        userId: 'admin-id',
        email: 'admin@example.com',
        roles: ['admin'],
      });

      jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['admin']);

      expect(guard.canActivate(mockContext)).toBe(true);
    });

    it('should allow access when user has one of multiple required roles', () => {
      const mockContext = createMockExecutionContext({
        userId: 'moderator-id',
        email: 'moderator@example.com',
        roles: ['moderator'],
      });

      jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['admin', 'moderator']);

      expect(guard.canActivate(mockContext)).toBe(true);
    });

    it('should allow access when user has multiple roles including required one', () => {
      const mockContext = createMockExecutionContext({
        userId: 'user-id',
        email: 'user@example.com',
        roles: ['user', 'admin', 'moderator'],
      });

      jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['admin']);

      expect(guard.canActivate(mockContext)).toBe(true);
    });

    it('should deny access when user does not have required role', () => {
      const mockContext = createMockExecutionContext({
        userId: 'user-id',
        email: 'user@example.com',
        roles: ['user'],
      });

      jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['admin']);

      expect(() => guard.canActivate(mockContext)).toThrow(ForbiddenException);
      expect(() => guard.canActivate(mockContext)).toThrow('Insufficient permissions');
    });

    it('should deny access when user has no roles', () => {
      const mockContext = createMockExecutionContext({
        userId: 'user-id',
        email: 'user@example.com',
        roles: [],
      });

      jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['admin']);

      expect(() => guard.canActivate(mockContext)).toThrow(ForbiddenException);
      expect(() => guard.canActivate(mockContext)).toThrow('Insufficient permissions');
    });

    it('should deny access when user object is missing', () => {
      const mockContext = createMockExecutionContext(undefined);

      jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['admin']);

      expect(() => guard.canActivate(mockContext)).toThrow(ForbiddenException);
      expect(() => guard.canActivate(mockContext)).toThrow('Insufficient permissions');
    });

    it('should deny access when user roles property is missing', () => {
      const mockContext = createMockExecutionContext({
        userId: 'user-id',
        email: 'user@example.com',
        roles: undefined,
      });

      jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['admin']);

      expect(() => guard.canActivate(mockContext)).toThrow(ForbiddenException);
      expect(() => guard.canActivate(mockContext)).toThrow('Insufficient permissions');
    });

    it('should use reflector to get roles from both handler and class', () => {
      const mockContext = createMockExecutionContext({
        userId: 'admin-id',
        email: 'admin@example.com',
        roles: ['admin'],
      });

      const reflectorSpy = jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['admin']);

      guard.canActivate(mockContext);

      expect(reflectorSpy).toHaveBeenCalledWith(ROLES_KEY, [
        mockContext.getHandler(),
        mockContext.getClass(),
      ]);
    });
  });
});

function createMockExecutionContext(user: any): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({
        user,
      }),
    }),
    getHandler: () => ({}),
    getClass: () => ({}),
  } as ExecutionContext;
}


