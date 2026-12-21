/**
 * Semver Utilities Tests
 */

import {
  extractVersion,
  parseMinVersion,
  normalizeVersion,
  compareVersions,
  satisfiesVersion,
  getHigherVersion,
} from '../semver-utils';

describe('Semver Utilities', () => {
  describe('extractVersion', () => {
    it('extracts version from "v1.2.3" format', () => {
      expect(extractVersion('v1.2.3')).toBe('1.2.3');
    });

    it('extracts version from "1.2.3" format', () => {
      expect(extractVersion('1.2.3')).toBe('1.2.3');
    });

    it('extracts version from "version 1.2.3" format', () => {
      expect(extractVersion('version 1.2.3')).toBe('1.2.3');
    });

    it('extracts version from multi-line output', () => {
      const output = 'Docker version 24.0.7, build afdd53b\nSome other line';
      expect(extractVersion(output)).toBe('24.0.7');
    });

    it('extracts 2-part version', () => {
      expect(extractVersion('24.0')).toBe('24.0');
    });

    it('returns null for invalid output', () => {
      expect(extractVersion('no version here')).toBeNull();
    });
  });

  describe('parseMinVersion', () => {
    it('parses >=1.2.3 format', () => {
      expect(parseMinVersion('>=1.2.3')).toBe('1.2.3');
    });

    it('parses >= 1.2.3 with space', () => {
      expect(parseMinVersion('>= 1.2.3')).toBe('1.2.3');
    });

    it('parses plain version', () => {
      expect(parseMinVersion('1.2.3')).toBe('1.2.3');
    });

    it('normalizes 2-part version', () => {
      expect(parseMinVersion('>=1.2')).toBe('1.2.0');
    });
  });

  describe('normalizeVersion', () => {
    it('normalizes 3-part version', () => {
      expect(normalizeVersion('1.2.3')).toBe('1.2.3');
    });

    it('normalizes 2-part version', () => {
      expect(normalizeVersion('1.2')).toBe('1.2.0');
    });

    it('normalizes 1-part version', () => {
      expect(normalizeVersion('1')).toBe('1.0.0');
    });
  });

  describe('compareVersions', () => {
    it('returns 0 for equal versions', () => {
      expect(compareVersions('1.2.3', '1.2.3')).toBe(0);
    });

    it('returns 1 for greater version', () => {
      expect(compareVersions('2.0.0', '1.9.9')).toBe(1);
    });

    it('returns -1 for lesser version', () => {
      expect(compareVersions('1.2.3', '1.2.4')).toBe(-1);
    });

    it('handles 2-part versions', () => {
      expect(compareVersions('24.0', '20.0.0')).toBe(1);
    });
  });

  describe('satisfiesVersion', () => {
    it('returns true when current >= required', () => {
      expect(satisfiesVersion('18.0.0', '>=16.0.0')).toBe(true);
    });

    it('returns true when current == required', () => {
      expect(satisfiesVersion('18.0.0', '>=18.0.0')).toBe(true);
    });

    it('returns false when current < required', () => {
      expect(satisfiesVersion('16.0.0', '>=18.0.0')).toBe(false);
    });
  });

  describe('getHigherVersion', () => {
    it('returns higher version', () => {
      expect(getHigherVersion('>=18.0.0', '>=20.0.0')).toBe('>=20.0.0');
    });

    it('returns first when equal', () => {
      expect(getHigherVersion('>=18.0.0', '>=18.0.0')).toBe('>=18.0.0');
    });
  });
});

