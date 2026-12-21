import { AppModule } from './app.module';

describe('AppModule', () => {
  it('should be defined', () => {
    expect(AppModule).toBeDefined();
  });

  it('should have expected module structure', () => {
    expect(AppModule).toHaveProperty('name');
    expect(AppModule.name).toBe('AppModule');
  });
});


