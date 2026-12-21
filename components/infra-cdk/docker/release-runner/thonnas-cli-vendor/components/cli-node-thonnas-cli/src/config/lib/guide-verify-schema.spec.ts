import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { validateConfigFile, validateSecretsFile } from './validator';

let tmp: string;

beforeAll(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'guide-verify-schema-'));
});

afterAll(async () => {
  await fs.rm(tmp, { recursive: true, force: true });
});

// @intent Write a metadata JSON file into the temp dir and return its path
async function write(name: string, data: unknown): Promise<string> {
  const file = path.join(tmp, name);
  await fs.writeFile(file, JSON.stringify(data), 'utf-8');
  return file;
}

const configWith = (entry: Record<string, unknown>, section: 'exports' | 'internal' = 'exports') => ({
  imports: [],
  exports: section === 'exports' ? [{ name: 'MY_VALUE', ...entry }] : [],
  internal: section === 'internal' ? [{ name: 'MY_VALUE', path: 'my.value', ...entry }] : [],
});

const secretsWith = (entry: Record<string, unknown>, section: 'exports' | 'internal' = 'exports') => ({
  imports: [],
  exports: section === 'exports' ? [{ name: 'MY_SECRET', sourceType: 'user-provided', ...entry }] : [],
  internal: section === 'internal' ? [{ name: 'MY_SECRET', path: 'my.secret', sourceType: 'user-provided', ...entry }] : [],
});

describe('guide/verify schema fields (config)', () => {
  it.each(['exports', 'internal'] as const)('accepts guide + verify string on user-provided %s', async (section) => {
    const file = await write(`c-ok-${section}.json`, configWith(
      { sourceType: 'user-provided', guide: 'docs/guides/a.md', verify: 'scripts/verify.js' }, section));
    await expect(validateConfigFile(file)).resolves.toBeUndefined();
  });

  it('accepts verify object with timeoutSeconds', async () => {
    const file = await write('c-ok-obj.json', configWith(
      { sourceType: 'user-provided', verify: { script: 'scripts/verify.sh', timeoutSeconds: 60 } }));
    await expect(validateConfigFile(file)).resolves.toBeUndefined();
  });

  it('accepts a guide without verify', async () => {
    const file = await write('c-ok-guide-only.json', configWith(
      { sourceType: 'user-provided', guide: 'docs/g.md' }));
    await expect(validateConfigFile(file)).resolves.toBeUndefined();
  });

  it('rejects the removed noVerifyReason key', async () => {
    const file = await write('c-reason.json', configWith(
      { sourceType: 'user-provided', guide: 'docs/g.md', noVerifyReason: 'x' }));
    await expect(validateConfigFile(file)).rejects.toThrow(/Config metadata invalid/);
  });

  it('rejects guide/verify on generated entries', async () => {
    for (const field of [{ guide: 'g.md' }, { verify: 'v.js' }]) {
      const file = await write('c-gen.json', configWith({ sourceType: 'generated', generator: { type: 'uuid' }, ...field }));
      await expect(validateConfigFile(file)).rejects.toThrow(/Config metadata invalid/);
    }
  });

  it.each(['/etc/passwd', 'C:\\x\\y.md', 'C:/x/y.md', '../up.md', 'a/../../b.md', '\\\\server\\share.md', 'a\\..\\b.md'])(
    'rejects unsafe path %s', async (bad) => {
      const file = await write('c-bad-path.json', configWith({ sourceType: 'user-provided', guide: bad }));
      await expect(validateConfigFile(file)).rejects.toThrow(/Config metadata invalid/);
    });

  it('accepts a nested relative path and a dotted file name', async () => {
    const file = await write('c-dots.json', configWith({ sourceType: 'user-provided', guide: 'docs/guides/v1..2.md' }));
    await expect(validateConfigFile(file)).resolves.toBeUndefined();
  });

  it('rejects out-of-range timeoutSeconds', async () => {
    const file = await write('c-timeout.json', configWith(
      { sourceType: 'user-provided', verify: { script: 'v.js', timeoutSeconds: 0 } }));
    await expect(validateConfigFile(file)).rejects.toThrow(/Config metadata invalid/);
  });
});

describe('guide/verify schema fields (secrets)', () => {
  it.each(['exports', 'internal'] as const)('accepts fields on user-provided %s', async (section) => {
    const file = await write(`s-ok-${section}.json`, secretsWith(
      { guide: 'docs/guides/a.md', verify: 'scripts/verify.js' }, section));
    await expect(validateSecretsFile(file)).resolves.toBeUndefined();
  });

  it('accepts fields on script-or-user-provided object sourceType', async () => {
    const file = await write('s-ok-sou.json', secretsWith({
      sourceType: { type: 'script-or-user-provided', script: 'scripts/read.js' },
      guide: 'docs/g.md', verify: 'scripts/v.js' }));
    await expect(validateSecretsFile(file)).resolves.toBeUndefined();
  });

  it('rejects fields on generated secrets', async () => {
    const file = await write('s-gen.json', secretsWith(
      { sourceType: 'generated', generator: { type: 'randomString', length: 8 }, guide: 'g.md' }));
    await expect(validateSecretsFile(file)).rejects.toThrow(/Secrets metadata invalid/);
  });

  it('rejects unsafe verify paths', async () => {
    await expect(validateSecretsFile(await write('s-bad.json', secretsWith({ verify: '../v.js' }))))
      .rejects.toThrow(/Secrets metadata invalid/);
  });

  it('keeps entries without the new fields valid (backward compatible)', async () => {
    const file = await write('s-plain.json', secretsWith({}));
    await expect(validateSecretsFile(file)).resolves.toBeUndefined();
  });
});

