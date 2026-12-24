/**
 * @intent Verify patch file collection respects .gitignore and binary/size guards
 */

import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import {
  walkFilesForPatchGeneration,
  decodePatchSourceForPatch,
  isProbablyBinaryBuffer,
  MAX_PATCH_SOURCE_BYTES,
} from '../patch-source-files';

describe('patch-source-files', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = path.join(os.tmpdir(), `patch-src-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    await fs.ensureDir(tmpDir);
  });

  afterEach(async () => {
    await fs.remove(tmpDir).catch(() => undefined);
  });

  it('walkFilesForPatchGeneration excludes paths matched by component .gitignore', async () => {
    await fs.writeFile(
      path.join(tmpDir, '.gitignore'),
      ['bin/', 'dist/', '*.exe', ''].join('\n'),
    );
    await fs.ensureDir(path.join(tmpDir, 'bin'));
    await fs.writeFile(path.join(tmpDir, 'bin', 'api-go.exe'), Buffer.from([0x4d, 0x5a, 0x01]));
    await fs.ensureDir(path.join(tmpDir, 'dist'));
    await fs.writeFile(path.join(tmpDir, 'dist', 'out.txt'), 'x');
    await fs.writeFile(path.join(tmpDir, 'main.go'), 'package main\n');

    const files = await walkFilesForPatchGeneration(tmpDir, tmpDir);
    const rels = files.map((f) => path.relative(tmpDir, f).replace(/\\/g, '/')).sort();

    expect(rels).toContain('main.go');
    expect(rels).not.toContain('bin/api-go.exe');
    expect(rels).not.toContain('dist/out.txt');
    expect(rels.some((r) => r.endsWith('.gitignore'))).toBe(true);
  });

  it('walkFilesForPatchGeneration hard-excludes generated and cache directories', async () => {
    await fs.outputFile(path.join(tmpDir, 'src', 'main.ts'), 'export const main = true;\n');
    await fs.outputFile(path.join(tmpDir, 'dist', 'bundle.js'), 'generated\n');
    await fs.outputFile(path.join(tmpDir, 'artifacts', 'thonnas-cli.exe'), 'generated\n');
    await fs.outputFile(path.join(tmpDir, 'build', 'bundle.js'), 'generated\n');
    await fs.outputFile(path.join(tmpDir, 'coverage', 'coverage.txt'), 'generated\n');
    await fs.outputFile(path.join(tmpDir, 'node_modules', 'pkg', 'index.js'), 'generated\n');
    await fs.outputFile(path.join(tmpDir, '.git', 'HEAD'), 'generated\n');
    await fs.outputFile(path.join(tmpDir, '.github', 'workflows', 'ci.yml'), 'name: leak\n');
    await fs.outputFile(path.join(tmpDir, '.thonnas', 'tmp', 'work.json'), '{}\n');
    await fs.outputFile(path.join(tmpDir, '.thonnas', 'cache', 'state.json'), '{}\n');
    await fs.outputFile(path.join(tmpDir, '.thonnas', 'backups', 'old.json'), '{}\n');
    await fs.outputFile(path.join(tmpDir, '.thonnas', 'config.json'), '{}\n');

    const files = await walkFilesForPatchGeneration(tmpDir, tmpDir);
    const rels = files.map((f) => path.relative(tmpDir, f).replace(/\\/g, '/')).sort();

    expect(rels).toContain('src/main.ts');
    expect(rels).toContain('.thonnas/config.json');
    expect(rels).not.toContain('dist/bundle.js');
    expect(rels).not.toContain('artifacts/thonnas-cli.exe');
    expect(rels).not.toContain('build/bundle.js');
    expect(rels).not.toContain('coverage/coverage.txt');
    expect(rels).not.toContain('node_modules/pkg/index.js');
    expect(rels).not.toContain('.git/HEAD');
    expect(rels).not.toContain('.github/workflows/ci.yml');
    expect(rels).not.toContain('.thonnas/tmp/work.json');
    expect(rels).not.toContain('.thonnas/cache/state.json');
    expect(rels).not.toContain('.thonnas/backups/old.json');
  });

  it('isProbablyBinaryBuffer detects NUL, PE, and ELF', () => {
    expect(isProbablyBinaryBuffer(Buffer.from('hello'))).toBe(false);
    expect(isProbablyBinaryBuffer(Buffer.from([0x4d, 0x5a]))).toBe(true);
    expect(isProbablyBinaryBuffer(Buffer.from([0x7f, 0x45, 0x4c, 0x46]))).toBe(true);
    expect(isProbablyBinaryBuffer(Buffer.from([0x61, 0, 0x62]))).toBe(true);
  });

  it('decodePatchSourceForPatch returns null for binary and oversized buffers', () => {
    expect(decodePatchSourceForPatch(Buffer.from([0x4d, 0x5a, 0x01]), 'x.exe')).toBe(null);
    const big = Buffer.alloc(MAX_PATCH_SOURCE_BYTES + 1, 0x41);
    expect(decodePatchSourceForPatch(big, 'big.txt')).toBe(null);
    expect(decodePatchSourceForPatch(Buffer.from('ok'), 'a.txt')).toBe('ok');
  });
});

