import {
  assertUnixScriptUsesLf,
  hasCrLfLineEndings,
  normalizeTextToLf,
  requiresUnixLfLineEndings,
  shouldNormalizePatchTextToLf,
} from '../text-eol';

describe('text-eol', () => {
  describe('requiresUnixLfLineEndings', () => {
    it('returns true for shell scripts', () => {
      expect(requiresUnixLfLineEndings('db-migrate/init/00-init-single.sh')).toBe(true);
      expect(requiresUnixLfLineEndings('scripts/start.bash')).toBe(true);
    });

    it('returns false for non-shell files', () => {
      expect(requiresUnixLfLineEndings('src/app.module.ts')).toBe(false);
      expect(requiresUnixLfLineEndings('scripts/start.bat')).toBe(false);
    });
  });

  describe('shouldNormalizePatchTextToLf', () => {
    it('normalizes patch text files except Windows-native scripts', () => {
      expect(shouldNormalizePatchTextToLf('components/api-nest/src/main.ts')).toBe(true);
      expect(shouldNormalizePatchTextToLf('components/dbt-mongo/db-migrate/init/00-init-single.sh')).toBe(true);
      expect(shouldNormalizePatchTextToLf('scripts/deploy.ps1')).toBe(false);
      expect(shouldNormalizePatchTextToLf('scripts/run.bat')).toBe(false);
    });
  });

  describe('normalizeTextToLf', () => {
    it('converts CRLF and lone CR to LF', () => {
      expect(normalizeTextToLf('#!/bin/bash\r\nset -e\r\n')).toBe('#!/bin/bash\nset -e\n');
      expect(normalizeTextToLf('line1\rline2\n')).toBe('line1\nline2\n');
    });
  });

  describe('hasCrLfLineEndings', () => {
    it('detects CRLF content', () => {
      expect(hasCrLfLineEndings('#!/bin/bash\nset -e\n')).toBe(false);
      expect(hasCrLfLineEndings('#!/bin/bash\r\nset -e\r\n')).toBe(true);
    });
  });

  describe('assertUnixScriptUsesLf', () => {
    it('throws when shell scripts contain CRLF', () => {
      expect(() => assertUnixScriptUsesLf('init.sh', '#!/bin/bash\r\n')).toThrow(/LF line endings/);
    });

    it('allows LF shell scripts', () => {
      expect(() => assertUnixScriptUsesLf('init.sh', '#!/bin/bash\n')).not.toThrow();
    });

    it('ignores non-shell files', () => {
      expect(() => assertUnixScriptUsesLf('app.ts', 'export {}\r\n')).not.toThrow();
    });
  });
});

