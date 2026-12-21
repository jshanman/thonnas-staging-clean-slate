import { CurrentUserPayload } from './current-user.decorator';

describe('CurrentUser Decorator', () => {
  it('should define CurrentUserPayload with userId', () => {
    const payload: CurrentUserPayload = {
      userId: 'user-123',
      email: 'test@example.com',
      roles: ['user'],
    };

    expect(payload.userId).toBe('user-123');
    expect(payload.email).toBe('test@example.com');
    expect(payload.roles).toEqual(['user']);
  });

  it('should define CurrentUserPayload with multiple roles', () => {
    const payload: CurrentUserPayload = {
      userId: 'id',
      email: 'test@example.com',
      roles: ['user', 'admin'],
    };

    expect(payload).toBeDefined();
    expect(payload.userId).toBeDefined();
    expect(payload.email).toBeDefined();
    expect(payload.roles).toBeDefined();
    expect(payload.roles.length).toBe(2);
  });

  it('should define CurrentUserPayload with admin role', () => {
    const adminPayload: CurrentUserPayload = {
      userId: 'admin-id',
      email: 'admin@example.com',
      roles: ['user', 'admin'],
    };

    expect(adminPayload.roles).toContain('admin');
    expect(adminPayload.roles).toContain('user');
  });
});


