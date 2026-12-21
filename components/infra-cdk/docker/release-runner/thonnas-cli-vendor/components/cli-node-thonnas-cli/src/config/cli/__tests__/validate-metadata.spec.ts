import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const script = path.resolve(__dirname, '..', 'validate-metadata.ts');
const tsNode = path.resolve(__dirname, '../../../../node_modules/ts-node/dist/bin.js');
let dir: string;

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vm-'));
  await fs.mkdir(path.join(dir, 'docs'), { recursive: true });
  await fs.writeFile(path.join(dir, 'docs', 'g.md'), 'Get the key', 'utf-8');
  await fs.writeFile(path.join(dir, 'thonnas-secrets.json'), JSON.stringify({
    imports: [],
    exports: [
      { name: 'K_ONE', sourceType: 'user-provided', guide: 'docs/g.md' },
      { name: 'K_TWO', sourceType: 'user-provided' },
    ],
  }), 'utf-8');
});
afterAll(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

// @intent Run validate-metadata via ts-node in the temp package and capture exit code and output
function run(...args: string[]) {
  return spawnSync(process.execPath, [tsNode, '--transpile-only', script, ...args], {
    cwd: dir,
    encoding: 'utf-8',
  });
}

describe('validate-metadata guide/verify', () => {
  it('warns about uncovered values but exits 0 by default', () => {
    const r = run('thonnas-secrets.json');
    expect(r.status).toBe(0);
    expect(r.stderr).toContain('K_TWO');
    expect(r.stdout).toContain('Guide/verify: 0 error(s), 1 warning(s)');
  });

  it('fails with --require-guide', () => {
    const r = run('--require-guide', 'thonnas-secrets.json');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('K_TWO');
    expect(r.stdout).toContain('1 error(s)');
  });
}, );

