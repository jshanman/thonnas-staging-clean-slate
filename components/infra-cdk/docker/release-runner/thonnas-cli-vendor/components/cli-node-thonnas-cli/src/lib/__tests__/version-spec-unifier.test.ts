import {
  unifyVersionSpecs,
  VersionConflictError,
  isVersionDistTag,
  normalizeSpecForIntersection,
} from '../version-spec-unifier';

describe('version-spec-unifier', () => {
  it('treats dist-tags as floating specs', () => {
    expect(isVersionDistTag('latest')).toBe(true);
    expect(isVersionDistTag('NEXT')).toBe(true);
    expect(isVersionDistTag('0.1.0')).toBe(false);
    expect(normalizeSpecForIntersection('latest')).toBe('*');
    expect(normalizeSpecForIntersection('^0.1.0')).toBe('^0.1.0');
  });

  it('keeps latest when every request is that tag', () => {
    expect(
      unifyVersionSpecs('@thonnas/infra-docker', [
        { range: 'latest', requiredBy: '@thonnas/api-nest' },
        { range: 'latest', requiredBy: '@thonnas/queue-sns' },
      ]),
    ).toBe('latest');
  });

  it('intersects latest with an exact pin to the pin', () => {
    expect(
      unifyVersionSpecs('@thonnas/infra-docker', [
        { range: 'latest', requiredBy: '@thonnas/api-nest' },
        { range: '0.1.0', requiredBy: '@thonnas/queue-sns' },
      ]),
    ).toBe('0.1.0');
  });

  it('intersects overlapping caret ranges', () => {
    expect(
      unifyVersionSpecs('@thonnas/pkg', [
        { range: '^0.1.0', requiredBy: 'a' },
        { range: '^0.1.2', requiredBy: 'b' },
      ]),
    ).toBe('^0.1.0 ^0.1.2');
  });

  it('throws when exact versions do not intersect', () => {
    expect(() =>
      unifyVersionSpecs('@thonnas/infra-docker', [
        { range: '0.1.0', requiredBy: '@thonnas/queue-sns' },
        { range: '0.2.0-beta.1', requiredBy: '@thonnas/api-nest' },
      ]),
    ).toThrow(VersionConflictError);
  });

  it('throws when caret ranges do not intersect', () => {
    expect(() =>
      unifyVersionSpecs('@thonnas/pkg', [
        { range: '^0.1.0', requiredBy: 'a' },
        { range: '^0.2.0', requiredBy: 'b' },
      ]),
    ).toThrow(/Incompatible versions for @thonnas\/pkg/);
  });
});

