import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect } from '@jest/globals';
import { parseLookupStdout, ScriptLookupCache, lookupScriptSecretValue } from '../script-or-user-provided';
import { validateSecretsFile } from '../../lib/validator';

describe('parseLookupStdout', () => {
  it('reads a JSON object of names to values', () => {
    expect(parseLookupStdout('{"FOO":"a","BAR":"b"}')).toEqual({ FOO: 'a', BAR: 'b' });
  });

  it('drops empty values and rejects non-objects', () => {
    expect(parseLookupStdout('{"FOO":"","BAR":"x"}')).toEqual({ BAR: 'x' });
    expect(parseLookupStdout('"just-a-string"')).toEqual({});
    expect(parseLookupStdout('[1]')).toEqual({});
    expect(parseLookupStdout('not json')).toEqual({});
    expect(parseLookupStdout('')).toEqual({});
  });
});

describe('lookupScriptSecretValue', () => {
  it('runs the script once and maps keys for each secret', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'script-lookup-'));
    await fs.writeFile(
      path.join(dir, 'lookup.js'),
      'process.stdout.write(JSON.stringify({ ALPHA: "one", BETA: "two" }));',
      'utf8',
    );
    const cache = new ScriptLookupCache();
    const spec = { type: 'script-or-user-provided' as const, script: 'lookup.js' };
    const ctx = { spec, env: 'development', componentDir: dir, projectRoot: dir, cache };
    expect(lookupScriptSecretValue({ ...ctx, secretName: 'ALPHA' })).toBe('one');
    expect(lookupScriptSecretValue({ ...ctx, secretName: 'BETA' })).toBe('two');
    expect(lookupScriptSecretValue({ ...ctx, secretName: 'MISSING' })).toBeUndefined();
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('runs a script whose path contains spaces and a quote (no shell, P7)', async () => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), 'script-lookup-q-'));
    // a double quote is not a legal Windows file name character, so use an apostrophe there
    const dir = path.join(base, process.platform === 'win32' ? "with space 'q" : 'with space "q"');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'lookup.js'), 'process.stdout.write(JSON.stringify({ ALPHA: "ok" }));', 'utf8');
    const value = lookupScriptSecretValue({
      spec: { type: 'script-or-user-provided', script: 'lookup.js' },
      secretName: 'ALPHA',
      env: 'development',
      componentDir: dir,
      projectRoot: base,
      cache: new ScriptLookupCache(),
    });
    expect(value).toBe('ok');
    await fs.rm(base, { recursive: true, force: true });
  });

  it('treats a failing script as empty so setup can prompt', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'script-lookup-fail-'));
    await fs.writeFile(path.join(dir, 'lookup.js'), 'process.exit(1);', 'utf8');
    const cache = new ScriptLookupCache();
    const value = lookupScriptSecretValue({
      spec: { type: 'script-or-user-provided', script: 'lookup.js' },
      secretName: 'FOO',
      env: 'development',
      componentDir: dir,
      projectRoot: dir,
      cache,
    });
    expect(value).toBeUndefined();
    await fs.rm(dir, { recursive: true, force: true });
  });
});

describe('thonnas-secrets schema', () => {
  it('accepts script-or-user-provided object sourceType', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'secrets-schema-'));
    const file = path.join(dir, 'thonnas-secrets.json');
    await fs.writeFile(
      file,
      JSON.stringify({
        imports: [],
        exports: [
          {
            name: 'AWS_ACCESS_KEY_ID',
            sourceType: { type: 'script-or-user-provided', script: 'scripts/config/read-aws-credentials.js' },
          },
        ],
      }),
      'utf8',
    );
    await expect(validateSecretsFile(file)).resolves.toBeUndefined();
    await fs.rm(dir, { recursive: true, force: true });
  });
});

