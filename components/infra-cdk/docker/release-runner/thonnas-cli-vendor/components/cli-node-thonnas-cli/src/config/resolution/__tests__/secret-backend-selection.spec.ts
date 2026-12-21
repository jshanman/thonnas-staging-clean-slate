import { describe, expect, it } from '@jest/globals';
import { selectBackend, isLocalSelectionEnv, SECRETS_BACKEND_KEY } from '../secret-backend-selection';

// @intent FEAT-018 phase 5 (AC-6.9): selection precedence and the rule that non-local envs ignore the process variable and `default`
const K = SECRETS_BACKEND_KEY;

describe('selectBackend', () => {
  it('is undefined when nothing is set', () => {
    expect(selectBackend({ default: {} }, 'development', {})).toBeUndefined();
  });
  it('prefers process env, then the env entry, then default (local envs)', () => {
    const cfg = { default: { [K]: 'from-default' }, development: { [K]: 'from-env-entry' } };
    expect(selectBackend(cfg, 'development', { [K]: 'from-proc' })).toEqual({ id: 'from-proc', source: 'env' });
    expect(selectBackend(cfg, 'development', {})).toEqual({ id: 'from-env-entry', source: 'project-env' });
    expect(selectBackend({ default: { [K]: 'from-default' } }, 'development', {})).toEqual({ id: 'from-default', source: 'project-default' });
  });
  it('ignores empty and whitespace values', () => {
    expect(selectBackend({ default: { [K]: '  ' } }, 'development', { [K]: '' })).toBeUndefined();
  });
  it('trims the id', () => {
    expect(selectBackend({ development: { [K]: ' x ' } }, 'development', {})?.id).toBe('x');
  });
  it('works for feature/* envs with default and process env', () => {
    expect(selectBackend({ default: { [K]: 'd' } }, 'feature/abc', {})?.id).toBe('d');
    expect(selectBackend({}, 'ephemeral/x', { [K]: 'p' })?.id).toBe('p');
  });
  it.each(['beta', 'staging', 'production'])('%s ignores the process variable and default, honours only its own entry', (env) => {
    expect(selectBackend({ default: { [K]: 'local-emulator' } }, env, { [K]: 'local-emulator' })).toBeUndefined();
    expect(selectBackend({ [env]: { [K]: 'aws-secrets-manager' } }, env, { [K]: 'local-emulator' })).toEqual({ id: 'aws-secrets-manager', source: 'project-env' });
  });
  it('knows local envs', () => {
    expect(['development', 'local', 'feature/a', 'ephemeral/b'].every(isLocalSelectionEnv)).toBe(true);
    expect(['beta', 'production', 'staging'].some(isLocalSelectionEnv)).toBe(false);
  });
});

