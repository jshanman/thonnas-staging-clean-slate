import { CommonModule } from './common.module';

describe('CommonModule', () => {
  it('should be defined', () => {
    expect(CommonModule).toBeDefined();
  });

  it('should have expected module structure', () => {
    expect(CommonModule).toHaveProperty('name');
    expect(CommonModule.name).toBe('CommonModule');
  });
});



