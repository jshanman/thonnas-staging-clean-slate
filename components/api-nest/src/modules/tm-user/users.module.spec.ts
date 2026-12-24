import { UsersModule } from './users.module';

describe('UsersModule', () => {
  it('should be defined', () => {
    expect(UsersModule).toBeDefined();
  });

  it('should have expected module structure', () => {
    expect(UsersModule).toHaveProperty('name');
    expect(UsersModule.name).toBe('UsersModule');
  });
});



