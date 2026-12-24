import { readdirSync, readFileSync } from 'fs';
import { join, relative } from 'path';
import * as ts from 'typescript';

/**
 * Agnosticism check (design Section 8.6, OQ-43; AC-7.1, AC-7.6): `tm-user` is a reusable module, so it must not import
 * a commerce engine, a feature-flag SDK or a sibling module. The scan reads import and require SPECIFIERS only (through
 * the TypeScript pre-processor), so a comment that merely mentions `api-medusa` does not count.
 * Each forbidden pattern has a negative case that feeds a source with such an import and expects the scan to fire.
 */

const FORBIDDEN: Array<{ name: string; pattern: RegExp }> = [
  { name: '@medusajs', pattern: /^@medusajs\// },
  { name: '@reorderjs', pattern: /^@reorderjs\// },
  { name: '@growthbook', pattern: /^@growthbook\// },
  { name: 'api-medusa', pattern: /api-medusa/ },
  { name: 'tm-ecommerce', pattern: /(^|\/)tm-ecommerce(\/|$)/ },
  { name: 'tm-user-attribution', pattern: /(^|\/)tm-user-attribution(\/|$)/ },
];
/** Rows that apply to the commerce projection files: engine imports only (their removal is Phase 13). */
const ENGINE_ONLY = new Set(['@medusajs', '@reorderjs', '@growthbook', 'api-medusa']);

const MODULE_DIR = __dirname;
const PROVIDER_FILES = [
  'user-attributes.service.ts',
  'user-attributes.errors.ts',
  'user-attributes.test-support.ts',
  'user-attributes.service.spec.ts',
  'user-attributes.conformance.spec.ts',
  'user-attributes.mongo.spec.ts',
  'user-soft-delete.ts',
  'user-soft-delete.test-support.ts',
  'user-soft-delete.spec.ts',
  'user-soft-delete.conformance.spec.ts',
  'user-soft-delete.mongo.spec.ts',
];

// @intent Return every import, export-from, require and dynamic import specifier of a source text
export function specifiersOf(source: string): string[] {
  return ts.preProcessFile(source, true, true).importedFiles.map((f) => f.fileName);
}

// @intent Return the names of the forbidden patterns a list of specifiers matches
export function violationsIn(specifiers: string[], only?: Set<string>): string[] {
  return FORBIDDEN.filter((f) => !only || only.has(f.name))
    .filter((f) => specifiers.some((s) => f.pattern.test(s)))
    .map((f) => f.name);
}

function tsFilesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : tsFilesUnder(full);
    return entry.name.endsWith('.ts') ? [full] : [];
  });
}

describe('tm-user agnosticism', () => {
  it('the new provider files import no engine, SDK or sibling module', () => {
    for (const file of PROVIDER_FILES) {
      const specifiers = specifiersOf(readFileSync(join(MODULE_DIR, file), 'utf8'));
      expect({ file, violations: violationsIn(specifiers) }).toEqual({ file, violations: [] });
    }
  });

  it('every soft-delete file is covered by the provider list', () => {
    const onDisk = tsFilesUnder(MODULE_DIR)
      .map((f) => relative(MODULE_DIR, f).replace(/\\/g, '/'))
      .filter((f) => f.startsWith('user-soft-delete'));
    expect(onDisk.sort()).toEqual(PROVIDER_FILES.filter((f) => f.startsWith('user-soft-delete')).sort());
  });

  it('every file of the module is free of sibling-module and SDK imports; projection files are checked for engines only', () => {
    const files = tsFilesUnder(MODULE_DIR);
    expect(files.length).toBeGreaterThan(30);
    for (const full of files) {
      const rel = relative(MODULE_DIR, full).replace(/\\/g, '/');
      const specifiers = specifiersOf(readFileSync(full, 'utf8'));
      expect({ rel, violations: violationsIn(specifiers) }).toEqual({ rel, violations: [] });
    }
  });

  describe('negative cases (the scan fires)', () => {
    it.each([
      ['@medusajs', "import { x } from '@medusajs/framework';"],
      ['@reorderjs', "import { x } from '@reorderjs/core';"],
      ['@growthbook', "const g = require('@growthbook/growthbook');"],
      ['api-medusa', "import { y } from '../../../../api-medusa/src/thing';"],
      ['tm-ecommerce', "export { z } from '../tm-ecommerce/index';"],
      ['tm-user-attribution', "const m = await import('../tm-user-attribution');"],
    ])('fires on a %s import', (name, source) => {
      expect(violationsIn(specifiersOf(source))).toEqual([name]);
    });

    it('does not fire on a comment or a string that only mentions the names', () => {
      const source = "// uses api-medusa and @medusajs/framework\n/* tm-ecommerce */\nconst s = \"@growthbook/x\";\nimport { a } from './a';";
      expect(violationsIn(specifiersOf(source))).toEqual([]);
    });

    it('the projection-files rule checks engines only: a sibling import there is not reported, an engine import is', () => {
      expect(violationsIn(specifiersOf("import a from '../tm-ecommerce/x';"), ENGINE_ONLY)).toEqual([]);
      expect(violationsIn(specifiersOf("import a from '@medusajs/x';"), ENGINE_ONLY)).toEqual(['@medusajs']);
    });
  });
});

/**
 * Phase 13 (R-7, design Section 8.6): `tm-user` has no commerce knowledge. The word rule reads the TEXT of every `.ts`, `.json` and `.md` file of the module (the import rule above
 * cannot see a namespace string, a fixture or a doc), so a commerce word anywhere is a violation. Two files are exempt: this spec (it holds the words as data) and the changelogs
 * (history). A fixture that needs a namespace uses a neutral one (`sample`).
 */
const FORBIDDEN_WORDS = ['commerce', 'entitlement', 'permissionIds', 'grantSources', 'revokedSources', 'registeredFirstName'];
const WORD_RULE = new RegExp(FORBIDDEN_WORDS.join('|'), 'i');
const WORD_EXEMPT = (rel: string): boolean => rel === 'agnosticism.spec.ts' || /^docs\/changelog[.]/.test(rel);

// @intent Return the forbidden words a text contains (case-insensitive), without repeats
export function wordsIn(text: string): string[] {
  return [...new Set(FORBIDDEN_WORDS.filter((w) => new RegExp(w, 'i').test(text)))];
}

function textFilesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' || entry.name === 'dist' ? [] : textFilesUnder(full);
    return /[.](ts|json|md)$/.test(entry.name) ? [full] : [];
  });
}

describe('tm-user knows no commerce word (Phase 13)', () => {
  it('no file of the module names a commerce word', () => {
    const offenders: Array<{ rel: string; words: string[] }> = [];
    for (const full of textFilesUnder(MODULE_DIR)) {
      const rel = relative(MODULE_DIR, full).replace(/\\/g, '/');
      if (WORD_EXEMPT(rel)) continue;
      const text = readFileSync(full, 'utf8');
      if (WORD_RULE.test(text)) offenders.push({ rel, words: wordsIn(text) });
    }
    expect(offenders).toEqual([]);
  });

  describe('negative cases (the word rule fires)', () => {
    it.each([
      ['commerce', "const ns = 'commerce';"],
      ['entitlement', '// the entitlement consumer'],
      ['permissionIds', 'bag.permissionIds = []'],
      ['grantSources', '{ grantSources: {} }'],
      ['revokedSources', '{ revokedSources: {} }'],
      ['registeredFirstName', "{ namespace: 'x', key: 'registeredFirstName' }"],
    ])('fires on %s', (word, text) => {
      expect(wordsIn(text)).toEqual([word]);
    });

    it('is case-insensitive and does not fire on neutral text', () => {
      expect(wordsIn('Commerce ENTITLEMENT')).toEqual(['commerce', 'entitlement']);
      expect(wordsIn("const sample = { namespace: 'sample', key: 'nickname' };")).toEqual([]);
    });

    it('the exemptions are exactly this spec and the changelogs', () => {
      expect(WORD_EXEMPT('agnosticism.spec.ts')).toBe(true);
      expect(WORD_EXEMPT('docs/changelog.0.2.0-beta.24.md')).toBe(true);
      expect(WORD_EXEMPT('docs/user-soft-delete.md')).toBe(false);
      expect(WORD_EXEMPT('entitlements.consumer.ts')).toBe(false);
    });
  });
});

