/**
 * Platform Utilities Tests
 */

import {
  getCurrentPlatform,
  matchesPlatform,
  getPlatformDisplayName,
} from '../utils/platform';

describe('Platform Utilities', () => {
  describe('getCurrentPlatform', () => {
    it('returns a valid platform string', () => {
      const platform = getCurrentPlatform();
      expect(['darwin', 'linux', 'win32']).toContain(platform);
    });
  });

  describe('matchesPlatform', () => {
    it('returns true for undefined filter (all platforms)', () => {
      expect(matchesPlatform(undefined, 'darwin')).toBe(true);
      expect(matchesPlatform(undefined, 'linux')).toBe(true);
      expect(matchesPlatform(undefined, 'win32')).toBe(true);
    });

    it('returns true for matching platform', () => {
      expect(matchesPlatform('darwin', 'darwin')).toBe(true);
      expect(matchesPlatform('linux', 'linux')).toBe(true);
      expect(matchesPlatform('win32', 'win32')).toBe(true);
    });

    it('returns false for non-matching platform', () => {
      expect(matchesPlatform('darwin', 'win32')).toBe(false);
      expect(matchesPlatform('linux', 'darwin')).toBe(false);
    });

    it('handles negation patterns', () => {
      expect(matchesPlatform('!darwin', 'win32')).toBe(true);
      expect(matchesPlatform('!darwin', 'linux')).toBe(true);
      expect(matchesPlatform('!darwin', 'darwin')).toBe(false);
    });
  });

  describe('getPlatformDisplayName', () => {
    it('returns human-readable names', () => {
      expect(getPlatformDisplayName('darwin')).toBe('macOS');
      expect(getPlatformDisplayName('linux')).toBe('Linux');
      expect(getPlatformDisplayName('win32')).toBe('Windows');
    });
  });
});

