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

  it('accepts label up to 63 characters', () => {
    const slug = `a${'b'.repeat(62)}`;
    expect(slug.length).toBe(63);
    expect(() => assertValidDeploySlug(slug)).not.toThrow();
  });

  it('rejects empty string via length check', () => {
    expect(() => assertValidDeploySlug('')).toThrow(/length must be between 1 and 63/);
  });

  it('rejects longer than 63 characters', () => {
    const slug = `a${'b'.repeat(63)}`;
    expect(slug.length).toBe(64);
    expect(() => assertValidDeploySlug(slug)).toThrow(/length must be between 1 and 63/);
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
    expect(() => assertValidDeploySlug('my_app')).toThrow(/only letters .* digits, and hyphens/);
    expect(() => assertValidDeploySlug('my.app')).toThrow(/only letters .* digits, and hyphens/);
  });
});

