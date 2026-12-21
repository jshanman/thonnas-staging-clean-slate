import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  checkGuideVerify,
  entryNeedsGuide,
  normalizeVerify,
  readGuideSummary,
  resolveInsidePackage,
  scriptCommand,
} from '../guide-verify';

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gv-check-'));
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

const meta = () => path.join(dir, 'thonnas-secrets.json');
async function put(rel: string, content: string) {
  const abs = path.join(dir, rel);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, content, 'utf-8');
}

describe('checkGuideVerify', () => {
  it('returns no findings for a covered entry', async () => {
    await put('docs/g.md', '# G\n\nGet the key.');
    await put('scripts/v.js', '');
    const f = await checkGuideVerify(meta(), {
      exports: [{ name: 'A', sourceType: 'user-provided', guide: 'docs/g.md', verify: 'scripts/v.js' }],
    });
    expect(f).toEqual([]);
  });

  it.each([
    ['missing guide file', { guide: 'docs/none.md' }, 'missing-guide-file'],
    ['bad extension', { guide: 'docs/g.txt' }, 'empty-guide'],
    ['missing verify', { guide: 'docs/g.md', verify: 'scripts/none.js' }, 'missing-verify-file'],
    ['unsupported verify ext', { guide: 'docs/g.md', verify: 'scripts/v.py' }, 'unsupported-verify-extension'],
    ['escaping guide', { guide: '../g.md' }, 'unsafe-path'],
    ['escaping verify', { guide: 'docs/g.md', verify: { script: '../v.js' } }, 'unsafe-path'],
  ])('reports %s', async (_n, fields, kind) => {
    await put('docs/g.md', 'text');
    await put('docs/g.txt', 'text');
    await put('scripts/v.py', '');
    const f = await checkGuideVerify(meta(), {
      exports: [{ name: 'A', sourceType: 'user-provided', ...fields }],
    });
    expect(f.map((x) => x.kind)).toContain(kind);
  });

  it('reports an empty guide file', async () => {
    await put('docs/g.md', '  \n');
    const f = await checkGuideVerify(meta(), {
      exports: [{ name: 'A', sourceType: 'user-provided', guide: 'docs/g.md' }],
    });
    expect(f.map((x) => x.kind)).toEqual(['empty-guide']);
  });

  it('flags uncovered user-provided entries but not generated ones', async () => {
    const f = await checkGuideVerify(meta(), {
      exports: [
        { name: 'A', sourceType: 'user-provided' },
        { name: 'B', sourceType: 'generated' },
        { name: 'C', sourceType: { type: 'script-or-user-provided' } },
      ],
      internal: [{ name: 'D', sourceType: 'imported' }],
    });
    expect(f.map((x) => `${x.entry}:${x.kind}`)).toEqual(['A:uncovered', 'C:uncovered']);
  });
});

describe('helpers', () => {
  it('normalizeVerify applies the default timeout', () => {
    expect(normalizeVerify('a.js')).toEqual({ script: 'a.js', timeoutSeconds: 30 });
    expect(normalizeVerify({ script: 'a.sh', timeoutSeconds: 5 })).toEqual({ script: 'a.sh', timeoutSeconds: 5 });
    expect(normalizeVerify(undefined)).toBeUndefined();
    expect(normalizeVerify({})).toBeUndefined();
  });

  it('scriptCommand uses node for js and bash otherwise', () => {
    expect(scriptCommand('/x/a.js')).toBe('node "/x/a.js"');
    expect(scriptCommand('/x/a.mjs')).toBe('node "/x/a.mjs"');
    expect(scriptCommand('/x/a.sh')).toBe('bash "/x/a.sh"');
  });

  it('entryNeedsGuide recognizes string and object forms', () => {
    expect(entryNeedsGuide('user-provided')).toBe(true);
    expect(entryNeedsGuide({ type: 'script-or-user-provided' })).toBe(true);
    expect(entryNeedsGuide('generated')).toBe(false);
    expect(entryNeedsGuide(undefined)).toBe(false);
  });

  it('resolveInsidePackage rejects traversal and absolute paths', async () => {
    expect(await resolveInsidePackage(dir, '../x')).toBeUndefined();
    expect(await resolveInsidePackage(dir, 'a/../../x')).toBeUndefined();
    expect(await resolveInsidePackage(dir, 'C:\\x')).toBeUndefined();
    expect(await resolveInsidePackage(dir, '/etc/passwd')).toBeUndefined();
    expect(await resolveInsidePackage(dir, 'docs/g.md')).toBe(path.resolve(dir, 'docs/g.md'));
  });

  it('readGuideSummary prefers front-matter summary, else first paragraph', async () => {
    await put('a.md', '---\nsummary: "Create an AWS key"\n---\n# T\n\nBody');
    await put('b.md', '# Title\n\nFirst paragraph\nsecond line.\n\nOther');
    expect(await readGuideSummary(path.join(dir, 'a.md'))).toBe('Create an AWS key');
    expect(await readGuideSummary(path.join(dir, 'b.md'))).toBe('First paragraph second line.');
    expect(await readGuideSummary(path.join(dir, 'none.md'))).toBe('');
  });

  it('accepts a guide alone: verify is optional', async () => {
    await put('docs/g.md', 'text');
    const f = await checkGuideVerify(meta(), {
      exports: [{ name: 'A', sourceType: 'user-provided', guide: 'docs/g.md' }],
    });
    expect(f).toEqual([]);
  });
});

