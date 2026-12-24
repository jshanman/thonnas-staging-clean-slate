import { ThonnasHealthModule } from './thonnas-health.module';

describe('ThonnasHealthModule', () => {
  it('should be defined', () => {
    expect(ThonnasHealthModule).toBeDefined();
  });

  it('should have expected module structure', () => {
    expect(ThonnasHealthModule).toHaveProperty('name');
    expect(ThonnasHealthModule.name).toBe('ThonnasHealthModule');
  });
});

