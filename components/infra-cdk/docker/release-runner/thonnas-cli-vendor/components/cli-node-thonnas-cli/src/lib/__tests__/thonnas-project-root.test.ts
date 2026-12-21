/**
 * Unit tests for findThonnasProjectRoot
 */

import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs-extra';
import { findThonnasProjectRoot } from '../thonnas-project-root';

describe('findThonnasProjectRoot', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = path.join(os.tmpdir(), `thonnas-project-root-${Date.now()}`);
    await fs.ensureDir(tmpDir);
  });

  afterEach(async () => {
    await fs.remove(tmpDir).catch(() => {});
  });

  it('returns dir that contains .thonnas', async () => {
    const root = path.join(tmpDir, 'repo');
    await fs.ensureDir(path.join(root, '.thonnas'));
    await fs.ensureDir(path.join(root, 'components', 'compA'));
    const fromCompA = path.join(root, 'components', 'compA');
    expect(findThonnasProjectRoot(fromCompA)).toBe(root);
    expect(findThonnasProjectRoot(root)).toBe(root);
  });

  it('returns dir that contains components when .thonnas missing', async () => {
    const root = path.join(tmpDir, 'repo');
    await fs.ensureDir(path.join(root, 'components', 'compA'));
    const fromCompA = path.join(root, 'components', 'compA');
    expect(findThonnasProjectRoot(fromCompA)).toBe(root);
  });

  it('returns startDir when no .thonnas or components found', () => {
    const deep = path.join(tmpDir, 'a', 'b', 'c');
    fs.ensureDirSync(deep);
    expect(findThonnasProjectRoot(deep)).toBe(deep);
  });

  it('does not treat leftover markers on os.tmpdir() as the project root', async () => {
    const deep = path.join(tmpDir, 'isolated', 'nested');
    await fs.ensureDir(deep);
    expect(findThonnasProjectRoot(deep)).toBe(deep);
  });

  it('prefers root with both .thonnas and components when a component also has .thonnas', async () => {
    const monorepoRoot = path.join(tmpDir, 'monorepo');
    await fs.ensureDir(path.join(monorepoRoot, '.thonnas'));
    await fs.ensureDir(path.join(monorepoRoot, 'components', 'cli-node-thonnas-cli', '.thonnas'));
    const fromCli = path.join(monorepoRoot, 'components', 'cli-node-thonnas-cli');
    expect(findThonnasProjectRoot(fromCli)).toBe(monorepoRoot);
  });
});

