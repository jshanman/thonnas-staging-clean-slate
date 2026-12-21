import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { hashScript, isTrusted, loadTrust, trustKey, trustScript, TRUST_FILE_RELATIVE } from '../trust';

let root: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'verify-trust-'));
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('trust store', () => {
  it('builds a stable key from package dir relative to the project', () => {
    expect(trustKey(root, path.join(root, 'components', 'infra-cdk'), 'scripts/v.js')).toBe('components/infra-cdk:scripts/v.js');
  });
  it('treats a missing file as nothing trusted', async () => {
    expect(await loadTrust(root)).toEqual({});
  });
  it('treats a corrupt or non-object file as nothing trusted', async () => {
    await fs.mkdir(path.join(root, '.thonnas'));
    await fs.writeFile(path.join(root, TRUST_FILE_RELATIVE), '{not json');
    expect(await loadTrust(root)).toEqual({});
    await fs.writeFile(path.join(root, TRUST_FILE_RELATIVE), '[1,2]');
    expect(await loadTrust(root)).toEqual({});
  });
  it('persists a trust decision and notices a changed script', async () => {
    const script = path.join(root, 'v.js');
    await fs.writeFile(script, 'process.exit(0)');
    const h1 = (await hashScript(script))!;
    await trustScript(root, 'p:v.js', h1);
    expect(isTrusted(await loadTrust(root), 'p:v.js', h1)).toBe(true);
    await fs.writeFile(script, 'process.exit(1)');
    const h2 = (await hashScript(script))!;
    expect(h2).not.toBe(h1);
    expect(isTrusted(await loadTrust(root), 'p:v.js', h2)).toBe(false);
  });
  it('ignores a trust file that is tracked by git (it could ship in a hostile repo)', async () => {
    const run = (...args: string[]) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    if (run('init').status !== 0) return; // git unavailable
    await trustScript(root, 'p:v.js', 'abc');
    expect(await loadTrust(root)).toEqual({ 'p:v.js': 'abc' });
    run('add', '-f', '.thonnas/trusted-verify.json');
    expect(await loadTrust(root)).toEqual({});
  });
  it('returns undefined when hashing a missing file', async () => {
    expect(await hashScript(path.join(root, 'nope.js'))).toBeUndefined();
  });
});

