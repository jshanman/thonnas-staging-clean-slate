import { describe, expect, it } from '@jest/globals';
import { defaultManagedSecretName } from './path-helpers';

describe('defaultManagedSecretName', () => {
  it('keeps the unslugged shape unchanged', () => {
    expect(defaultManagedSecretName('My Proj', 'staging', 'api', 'redis')).toBe('myproj/staging/api/redis');
    expect(defaultManagedSecretName(undefined, 'staging', 'api', 'redis')).toBe('staging/api/redis');
  });

  it('adds the deploy slug as its own segment after the env', () => {
    expect(defaultManagedSecretName('proj', 'staging', 'api', 'redis', 'feat-1')).toBe('proj/staging/feat-1/api/redis');
  });
});

