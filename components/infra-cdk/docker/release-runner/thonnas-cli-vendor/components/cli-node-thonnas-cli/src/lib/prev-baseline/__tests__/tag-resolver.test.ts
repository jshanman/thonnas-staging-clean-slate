/**
 * Pure tag-selection logic.
 */

import { parseTagVersion, selectPreviousTag } from '../tag-resolver';

const ctx = { packageName: '@thonnas/tm-user', unscopedName: 'tm-user' };

describe('parseTagVersion', () => {
  it.each([
    ['1.2.3', '1.2.3'],
    ['v1.2.3', '1.2.3'],
    ['0.2.0-beta.9', '0.2.0-beta.9'],
    ['v0.2.0-beta.10', '0.2.0-beta.10'],
    ['@thonnas/tm-user@1.2.3', '1.2.3'],
    ['@thonnas/tm-user@0.2.0-beta.4', '0.2.0-beta.4'],
    ['tm-user-1.2.3', '1.2.3'],
    ['tm-user-0.2.0-beta.4', '0.2.0-beta.4'],
  ])('reads %s as %s', (tag, expected) => {
    expect(parseTagVersion(tag, ctx)).toBe(expected);
  });

  it.each(['latest', 'release', 'beta', 'v1', '1.2', 'other-1.2.3', '@other/pkg@1.2.3', 'tm-user-', '@thonnas/tm-user@'])(
    'ignores %s',
    (tag) => {
      expect(parseTagVersion(tag, ctx)).toBeNull();
    },
  );
});

describe('selectPreviousTag', () => {
  it('picks the highest version strictly below the current one', () => {
    const r = selectPreviousTag(['1.0.0', '1.1.0', '1.2.0', '2.0.0'], '1.2.0', ctx);
    expect(r).toEqual({ tag: '1.1.0', version: '1.1.0' });
  });

  it('orders prereleases numerically (beta.9 < beta.10)', () => {
    const tags = ['0.2.0-beta.2', '0.2.0-beta.9', '0.2.0-beta.10', '0.2.0-beta.11'];
    expect(selectPreviousTag(tags, '0.2.0-beta.11', ctx)?.version).toBe('0.2.0-beta.10');
    expect(selectPreviousTag(tags, '0.2.0-beta.10', ctx)?.version).toBe('0.2.0-beta.9');
  });

  it('treats a prerelease as lower than its release', () => {
    expect(selectPreviousTag(['0.2.0-beta.24', '0.1.0'], '0.2.0', ctx)?.version).toBe('0.2.0-beta.24');
  });

  it('never picks the version being built, nor anything above it', () => {
    expect(selectPreviousTag(['1.0.0', 'v1.0.0'], '1.0.0', ctx)).toBeNull();
    expect(selectPreviousTag(['3.0.0', '2.0.0'], '1.0.0', ctx)).toBeNull();
  });

  it('ignores tags that are not versions', () => {
    expect(selectPreviousTag(['latest', 'stable', '1.0.0'], '1.1.0', ctx)?.tag).toBe('1.0.0');
  });

  it('returns null for an empty list or an invalid current version', () => {
    expect(selectPreviousTag([], '1.0.0', ctx)).toBeNull();
    expect(selectPreviousTag(['1.0.0'], 'not-a-version', ctx)).toBeNull();
  });

  it('keeps the first of equal versions (stable choice)', () => {
    expect(selectPreviousTag(['1.0.0', 'v1.0.0'], '1.1.0', ctx)?.tag).toBe('1.0.0');
  });

  it('mixes tag styles when choosing', () => {
    const r = selectPreviousTag(['v1.0.0', '@thonnas/tm-user@1.1.0', 'tm-user-1.2.0'], '1.3.0', ctx);
    expect(r).toEqual({ tag: 'tm-user-1.2.0', version: '1.2.0' });
  });
});

