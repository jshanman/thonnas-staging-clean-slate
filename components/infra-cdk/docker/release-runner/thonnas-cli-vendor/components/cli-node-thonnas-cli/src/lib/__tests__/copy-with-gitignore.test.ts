/**
 * Tests for copyWithGitignore and .thonnas-ignore behavior.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import { copyWithGitignore } from '../copy-with-gitignore';

describe('copyWithGitignore', () => {
  let tmpDir: string;
  let srcDir: string;
  let destDir: string;

  beforeEach(async () => {
    tmpDir = path.join(os.tmpdir(), `copy-gitignore-test-${Date.now()}`);
    srcDir = path.join(tmpDir, 'src');
    destDir = path.join(tmpDir, 'dest');
    await fs.ensureDir(srcDir);
  });

  afterEach(async () => {
    try {
      await fs.remove(tmpDir);
    } catch {
      // ignore
    }
  });

  it('copies files when no ignore files exist', async () => {
    await fs.writeFile(path.join(srcDir, 'a.txt'), 'a');
    await fs.writeFile(path.join(srcDir, 'b.txt'), 'b');
    await copyWithGitignore(srcDir, destDir);
    expect(await fs.pathExists(path.join(destDir, 'a.txt'))).toBe(true);
    expect(await fs.pathExists(path.join(destDir, 'b.txt'))).toBe(true);
  });

  it('excludes paths listed in .thonnas-ignore at source root', async () => {
    await fs.writeFile(path.join(srcDir, 'a.txt'), 'a');
    await fs.writeFile(path.join(srcDir, 'b.txt'), 'b');
    await fs.writeFile(path.join(srcDir, 'package-lock.json'), '{}');
    await fs.writeFile(path.join(srcDir, '.thonnas-ignore'), 'package-lock.json\n');
    await copyWithGitignore(srcDir, destDir, { thonnasIgnoreRoot: srcDir });

    expect(await fs.pathExists(path.join(destDir, 'a.txt'))).toBe(true);
    expect(await fs.pathExists(path.join(destDir, 'b.txt'))).toBe(true);
    expect(await fs.pathExists(path.join(destDir, 'package-lock.json'))).toBe(false);
  });

  it('excludes directory when listed in .thonnas-ignore', async () => {
    await fs.ensureDir(path.join(srcDir, 'dist'));
    await fs.writeFile(path.join(srcDir, 'dist', 'out.js'), 'x');
    await fs.writeFile(path.join(srcDir, 'keep.txt'), 'keep');
    await fs.writeFile(path.join(srcDir, '.thonnas-ignore'), 'dist\n');
    await copyWithGitignore(srcDir, destDir, { thonnasIgnoreRoot: srcDir });

    expect(await fs.pathExists(path.join(destDir, 'keep.txt'))).toBe(true);
    expect(await fs.pathExists(path.join(destDir, 'dist'))).toBe(false);
  });

  it('does not apply .thonnas-ignore when thonnasIgnoreRoot is not set', async () => {
    await fs.writeFile(path.join(srcDir, 'package-lock.json'), '{}');
    await fs.writeFile(path.join(srcDir, '.thonnas-ignore'), 'package-lock.json\n');
    await copyWithGitignore(srcDir, destDir);

    expect(await fs.pathExists(path.join(destDir, 'package-lock.json'))).toBe(true);
  });

  it('applies root .gitignore patterns to nested paths (same as Git)', async () => {
    await fs.writeFile(path.join(srcDir, '.gitignore'), '*.log\nbin/\n');
    await fs.ensureDir(path.join(srcDir, 'deep', 'nested'));
    await fs.writeFile(path.join(srcDir, 'deep', 'nested', 'trace.log'), 'x');
    await fs.writeFile(path.join(srcDir, 'deep', 'nested', 'keep.txt'), 'ok');
    await fs.ensureDir(path.join(srcDir, 'bin'));
    await fs.writeFile(path.join(srcDir, 'bin', 'tool.exe'), 'MZ');
    await copyWithGitignore(srcDir, destDir);

    expect(await fs.pathExists(path.join(destDir, 'deep', 'nested', 'keep.txt'))).toBe(true);
    expect(await fs.pathExists(path.join(destDir, 'deep', 'nested', 'trace.log'))).toBe(false);
    expect(await fs.pathExists(path.join(destDir, 'bin'))).toBe(false);
  });
});

