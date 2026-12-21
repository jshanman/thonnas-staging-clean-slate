import { describe, expect, it } from '@jest/globals';
import { getEffectiveDefault } from '../default-by-env';

describe('getEffectiveDefault', () => {
  it('returns defaultByEnv[env] when present', () => {
    const entry = {
      default: '',
      defaultByEnv: {
        development: 'http://infra-cdk-localstack:4566',
        beta: '',
        default: '',
      },
    };
    expect(getEffectiveDefault(entry, 'development')).toBe('http://infra-cdk-localstack:4566');
    expect(getEffectiveDefault(entry, 'beta')).toBe('');
  });

  it('falls back to defaultByEnv["default"] when env key absent', () => {
    const entry = {
      default: 'fallback',
      defaultByEnv: {
        default: 'from-default-key',
      },
    };
    expect(getEffectiveDefault(entry, 'production')).toBe('from-default-key');
  });

  it('falls back to default when defaultByEnv env and default key absent', () => {
    const entry = {
      default: 'root-default',
      defaultByEnv: { development: 'dev-only' },
    };
    expect(getEffectiveDefault(entry, 'beta')).toBe('root-default');
  });

  it('returns undefined for null/undefined entry', () => {
    expect(getEffectiveDefault(undefined, 'development')).toBeUndefined();
    expect(getEffectiveDefault(null, 'development')).toBeUndefined();
  });

  it('returns undefined when no default available', () => {
    const entry = { defaultByEnv: { production: 'prod' } };
    expect(getEffectiveDefault(entry, 'beta')).toBeUndefined();
  });

  it('handles empty string as valid value', () => {
    const entry = {
      default: 'non-empty',
      defaultByEnv: { beta: '', default: '' },
    };
    expect(getEffectiveDefault(entry, 'beta')).toBe('');
    expect(getEffectiveDefault(entry, 'production')).toBe('');
  });
});

