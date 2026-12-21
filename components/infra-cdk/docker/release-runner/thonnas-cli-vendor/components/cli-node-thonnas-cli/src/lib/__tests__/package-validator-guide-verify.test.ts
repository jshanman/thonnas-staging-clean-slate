import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PackageValidator } from '../package-validator';

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pv-gv-'));
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

async function put(rel: string, content: string) {
  const abs = path.join(dir, rel);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, content, 'utf-8');
}

describe('guide-verify-references rule', () => {
  const run = () => new PackageValidator().runRule('guide-verify-references', dir);

  it('passes when no metadata files exist', async () => {
    expect(await run()).toEqual({ valid: true, errors: [], warnings: [] });
  });

  it('errors on a missing guide file and warns on uncovered values', async () => {
    await put('thonnas-secrets.json', JSON.stringify({
      imports: [],
      exports: [
        { name: 'A', sourceType: 'user-provided', guide: 'docs/none.md' },
        { name: 'B', sourceType: 'user-provided' },
      ],
    }));
    const r = await run();
    expect(r.valid).toBe(false);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatchObject({ rule: 'guide-verify-references', file: path.join(dir, 'thonnas-secrets.json') });
    expect(r.errors[0].message).toContain('A:');
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0].message).toContain('B:');
  });

  it('only warns (valid) when entries are merely uncovered', async () => {
    await put('thonnas-config.json', JSON.stringify({ imports: [], exports: [{ name: 'A', sourceType: 'user-provided' }] }));
    const r = await run();
    expect(r.valid).toBe(true);
    expect(r.warnings).toHaveLength(1);
  });

  it('resolves references of nested module manifests against the module directory', async () => {
    await put('src/modules/m1/docs/g.md', 'guide');
    await put('src/modules/m1/thonnas-config.json', JSON.stringify({
      imports: [], exports: [{ name: 'A', sourceType: 'user-provided', guide: 'docs/g.md' }],
    }));
    expect(await run()).toEqual({ valid: true, errors: [], warnings: [] });
  });
});

