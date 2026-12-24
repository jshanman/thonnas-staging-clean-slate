import { describe, expect, it } from '@jest/globals';
import { assertValidDeploySlug } from './validate-deploy-slug';

describe('assertValidDeploySlug', () => {
  it('accepts single letter', () => {
    expect(() => assertValidDeploySlug('a')).not.toThrow();
  });

  it('accepts letters, digits, and internal hyphens', () => {
    expect(() => assertValidDeploySlug('beta')).not.toThrow();
    expect(() => assertValidDeploySlug('my-service')).not.toThrow();
    expect(() => assertValidDeploySlug('rel1a')).not.toThrow();
    expect(() => assertValidDeploySlug('a-b-c')).not.toThrow();
  });

  it('accepts a slug up to 32 characters, the length infra providers keep', () => {
    const slug = `a${'b'.repeat(31)}`;
    expect(slug.length).toBe(32);
    expect(() => assertValidDeploySlug(slug)).not.toThrow();
  });

  it('rejects empty string via length check', () => {
    expect(() => assertValidDeploySlug('')).toThrow(/length must be between 1 and 32/);
  });

  it('rejects longer than 32 characters, which a provider would cut', () => {
    const slug = `a${'b'.repeat(32)}`;
    expect(slug.length).toBe(33);
    expect(() => assertValidDeploySlug(slug)).toThrow(/length must be between 1 and 32/);
  });

  it('rejects uppercase and names the lowercase slug to use', () => {
    expect(() => assertValidDeploySlug('Feat1')).toThrow(/lowercase letters only.*pass "feat1"/);
    expect(() => assertValidDeploySlug('my-Service')).toThrow(/lowercase letters only/);
  });

  it('rejects a doubled hyphen, which a provider would collapse', () => {
    expect(() => assertValidDeploySlug('a--b')).toThrow(/doubled hyphen.*"a-b"/);
  });

  it('accepts exactly what the provider keeps unchanged', () => {
    // Same steps as infra-cdk sanitizeDeploySlug
    const providerName = (value: string): string =>
      value.trim().toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 32);
    for (const slug of ['a', 'beta', 'my-service', 'pr-42', 'b-123-x', `a${'b'.repeat(31)}`]) {
      expect(() => assertValidDeploySlug(slug)).not.toThrow();
      expect(providerName(slug)).toBe(slug);
    }
    for (const slug of ['Feat1', 'a--b', 'a_b', 'a.b', 'abc-', '-abc', `a${'b'.repeat(32)}`]) {
      expect(providerName(slug)).not.toBe(slug);
      expect(() => assertValidDeploySlug(slug)).toThrow(/Invalid deploy slug/);
    }
  });

  it('rejects leading digit', () => {
    expect(() => assertValidDeploySlug('1abc')).toThrow(/must start with a letter/);
  });

  it('rejects leading hyphen', () => {
    expect(() => assertValidDeploySlug('-abc')).toThrow(/must start with a letter/);
  });

  it('rejects trailing hyphen', () => {
    expect(() => assertValidDeploySlug('abc-')).toThrow(/must not end with a hyphen/);
  });

  it('rejects underscores and other characters', () => {
    expect(() => assertValidDeploySlug('my_app')).toThrow(/only lowercase letters .* digits, and hyphens/);
    expect(() => assertValidDeploySlug('my.app')).toThrow(/only lowercase letters .* digits, and hyphens/);
  });
});

describe('normalizeDeploySlug / resolveDeploySlug', () => {
  const { normalizeDeploySlug, resolveDeploySlug } = require('./validate-deploy-slug') as typeof import('./validate-deploy-slug');

  it('reads empty, blank, all-separator and non-string values as no slug', () => {
    for (const empty of [undefined, null, true, false, '', '  ', '-', '---', ' - ']) {
      expect(normalizeDeploySlug(empty)).toBeUndefined();
    }
    expect(normalizeDeploySlug('  feat1 ')).toBe('feat1');
  });

  it('prefers the flag, then THONNAS_DEPLOY_SLUG, then nothing', () => {
    expect(resolveDeploySlug('flag', { THONNAS_DEPLOY_SLUG: 'env' })).toBe('flag');
    expect(resolveDeploySlug(undefined, { THONNAS_DEPLOY_SLUG: 'env' })).toBe('env');
    expect(resolveDeploySlug(true, { THONNAS_DEPLOY_SLUG: ' env ' })).toBe('env');
    expect(resolveDeploySlug('', { THONNAS_DEPLOY_SLUG: 'env' })).toBe('env');
    expect(resolveDeploySlug(undefined, {})).toBeUndefined();
    expect(resolveDeploySlug('-', { THONNAS_DEPLOY_SLUG: '--' })).toBeUndefined();
  });

  it('throws on a slug that is set but invalid', () => {
    expect(() => resolveDeploySlug('has_underscore', {})).toThrow(/Invalid deploy slug/);
    expect(() => resolveDeploySlug(undefined, { THONNAS_DEPLOY_SLUG: '1abc' })).toThrow(/must start with a letter/);
  });
});

describe('deploySlugFromRef', () => {
  const { deploySlugFromRef, MAX_DERIVED_DEPLOY_SLUG_LENGTH } = require('./validate-deploy-slug') as typeof import('./validate-deploy-slug');

  it('lowercases and turns every other character run into one hyphen', () => {
    expect(deploySlugFromRef('feature/My_Thing')).toBe('feature-my-thing');
    expect(deploySlugFromRef('refs/heads/fix//Login..Page')).toBe('fix-login-page');
    expect(deploySlugFromRef('--Feat__1--')).toBe('feat-1');
    expect(deploySlugFromRef('pr-42')).toBe('pr-42');
  });

  it('prefixes a name that would start with a digit', () => {
    expect(deploySlugFromRef('123-hotfix')).toBe('b-123-hotfix');
  });

  it('keeps long names within 32 characters and apart from each other', () => {
    const a = deploySlugFromRef('feature/a-very-long-branch-name-that-keeps-going-one');
    const b = deploySlugFromRef('feature/a-very-long-branch-name-that-keeps-going-two');
    for (const slug of [a, b]) {
      expect(slug.length).toBeLessThanOrEqual(MAX_DERIVED_DEPLOY_SLUG_LENGTH);
      expect(slug).toMatch(/^[a-z][a-z0-9-]*[a-z0-9]$/);
      expect(slug).not.toMatch(/--/);
      expect(() => assertValidDeploySlug(slug)).not.toThrow();
    }
    expect(a).not.toBe(b);
    expect(deploySlugFromRef('feature/a-very-long-branch-name-that-keeps-going-one')).toBe(a);
  });

  it('refuses a ref with nothing to build a slug from, instead of yielding no slug', () => {
    for (const bad of ['', '   ', '---', '//', 'refs/heads/__']) {
      expect(() => deploySlugFromRef(bad)).toThrow(/Cannot derive a deploy slug/);
    }
  });
});

