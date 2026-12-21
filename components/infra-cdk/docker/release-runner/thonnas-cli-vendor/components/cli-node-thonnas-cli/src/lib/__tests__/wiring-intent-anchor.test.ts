/// <reference types="jest" />
/**
 * Unit tests for wiring `@intent` anchors (P10d): builder/leader, detection, and the
 * deterministic unified-diff anchor injector (incl. hunk re-counting + idempotency).
 */

import { describe, it, expect } from '@jest/globals';
import {
  wiringIntentCommentLeader,
  buildWiringIntentAnchor,
  hasWiringIntentAnchor,
  wiringIntentAnchorPattern,
  injectWiringAnchorsIntoPatch,
} from '../wiring-intent-anchor';

describe('wiring-intent-anchor', () => {
  describe('comment leader + builder', () => {
    it('maps languages to leaders (default //)', () => {
      expect(wiringIntentCommentLeader('typescript')).toBe('//');
      expect(wiringIntentCommentLeader('go')).toBe('//');
      expect(wiringIntentCommentLeader('python')).toBe('#');
      expect(wiringIntentCommentLeader('yaml')).toBe('#');
      expect(wiringIntentCommentLeader('unknown-lang')).toBe('//');
      expect(wiringIntentCommentLeader(undefined)).toBe('//');
    });

    it('builds minimal single-line anchors', () => {
      expect(buildWiringIntentAnchor('tm-user', 'wire tm-user', 'typescript')).toBe(
        '// @intent [tm-user] wire tm-user',
      );
      expect(buildWiringIntentAnchor('tm-user', 'register   user\nmodule', 'python')).toBe(
        '# @intent [tm-user] register user module',
      );
    });

    it('detects module anchors', () => {
      const text = 'foo\n// @intent [tm-user] wire tm-user\nbar';
      expect(hasWiringIntentAnchor(text, 'tm-user')).toBe(true);
      expect(hasWiringIntentAnchor(text, 'tm-cache')).toBe(false);
      expect(wiringIntentAnchorPattern('tm-user').test(text)).toBe(true);
    });
  });

  describe('injectWiringAnchorsIntoPatch', () => {
    it('prefixes a single added run and re-counts the hunk', () => {
      const patch = [
        'diff --git a/src/app.module.ts b/src/app.module.ts',
        '--- a/src/app.module.ts',
        '+++ b/src/app.module.ts',
        '@@ -1,2 +1,3 @@',
        ' line A',
        '+TmUserModule,',
        ' line C',
        '',
      ].join('\n');

      const result = injectWiringAnchorsIntoPatch(patch, 'tm-user', 'typescript');

      expect(result).toContain('+// @intent [tm-user] wire tm-user');
      // anchor immediately precedes the wiring addition
      expect(result).toContain('+// @intent [tm-user] wire tm-user\n+TmUserModule,');
      // new-count incremented by 1 (3 -> 4); old-count unchanged
      expect(result).toContain('@@ -1,2 +1,4 @@');
    });

    it('adds one anchor per contiguous added run', () => {
      const patch = [
        'diff --git a/m.go b/m.go',
        '--- a/m.go',
        '+++ b/m.go',
        '@@ -1,4 +1,6 @@',
        ' import (',
        '+\ttmuser "x/tm-user"',
        ' )',
        ' var mods = []M{',
        '+\ttmuser.Wire,',
        ' }',
        '',
      ].join('\n');

      const result = injectWiringAnchorsIntoPatch(patch, 'tm-user', 'go');
      const anchorCount = (result.match(/@intent \[tm-user\] wire tm-user/g) || []).length;
      expect(anchorCount).toBe(2);
      // 2 added lines + 2 anchors = newCount 6 -> 8
      expect(result).toContain('@@ -1,4 +1,8 @@');
      // indentation of the added line is mirrored on the anchor
      expect(result).toContain('+\t// @intent [tm-user] wire tm-user\n+\ttmuser "x/tm-user"');
    });

    it('is idempotent when the added run already starts with an anchor', () => {
      const patch = [
        'diff --git a/a.ts b/a.ts',
        '--- a/a.ts',
        '+++ b/a.ts',
        '@@ -1,1 +1,3 @@',
        ' x',
        '+// @intent [tm-user] wire tm-user',
        '+TmUserModule,',
        '',
      ].join('\n');

      const result = injectWiringAnchorsIntoPatch(patch, 'tm-user', 'typescript');
      const anchorCount = (result.match(/@intent \[tm-user\]/g) || []).length;
      expect(anchorCount).toBe(1);
      // unchanged hunk header
      expect(result).toContain('@@ -1,1 +1,3 @@');
    });

    it('skips blank added lines', () => {
      const patch = [
        'diff --git a/a.ts b/a.ts',
        '--- a/a.ts',
        '+++ b/a.ts',
        '@@ -1,1 +1,2 @@',
        ' x',
        '+',
        '',
      ].join('\n');

      const result = injectWiringAnchorsIntoPatch(patch, 'tm-user', 'typescript');
      expect(result).not.toContain('@intent');
      expect(result).toContain('@@ -1,1 +1,2 @@');
    });

    it('returns empty input unchanged', () => {
      expect(injectWiringAnchorsIntoPatch('', 'tm-user', 'typescript')).toBe('');
    });
  });
});

