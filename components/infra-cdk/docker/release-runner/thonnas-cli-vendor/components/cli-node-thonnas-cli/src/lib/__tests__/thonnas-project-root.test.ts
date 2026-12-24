/**
 * Unit tests for findThonnasProjectRoot
 */

import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs-extra';
import { findThonnasProjectRoot, tryFindThonnasProjectRoot } from '../thonnas-project-root';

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

  it('prefers the closer directory with components over a farther bare .thonnas ancestor', async () => {
    const outer = path.join(tmpDir, 'outer');
    await fs.ensureDir(path.join(outer, '.thonnas')); // stray marker, no components -- no real project
    const project = path.join(outer, 'project');
    await fs.ensureDir(path.join(project, 'components', 'compA'));
    const fromCompA = path.join(project, 'components', 'compA');
    expect(findThonnasProjectRoot(fromCompA)).toBe(project);
  });

  it('prefers root with both .thonnas and components when a component also has .thonnas', async () => {
    const monorepoRoot = path.join(tmpDir, 'monorepo');
    await fs.ensureDir(path.join(monorepoRoot, '.thonnas'));
    await fs.ensureDir(path.join(monorepoRoot, 'components', 'cli-node-thonnas-cli', '.thonnas'));
    const fromCli = path.join(monorepoRoot, 'components', 'cli-node-thonnas-cli');
    expect(findThonnasProjectRoot(fromCli)).toBe(monorepoRoot);
  });

  describe('global root exclusion (FEAT-017)', () => {
    let savedGlobalHome: string | undefined;

    beforeEach(() => {
      savedGlobalHome = process.env.THONNAS_GLOBAL_HOME;
    });

    afterEach(() => {
      if (savedGlobalHome === undefined) delete process.env.THONNAS_GLOBAL_HOME;
      else process.env.THONNAS_GLOBAL_HOME = savedGlobalHome;
    });

    it('does not treat the global root as a project and returns null from tryFind', async () => {
      const home = path.join(tmpDir, 'home');
      await fs.ensureDir(path.join(home, '.thonnas', 'libs'));
      const cwd = path.join(home, 'work', 'scratch');
      await fs.ensureDir(cwd);
      process.env.THONNAS_GLOBAL_HOME = home;
      expect(tryFindThonnasProjectRoot(cwd)).toBeNull();
      expect(findThonnasProjectRoot(cwd)).toBe(cwd);
    });

    it('still finds a real project nested under the global root', async () => {
      const home = path.join(tmpDir, 'home');
      const project = path.join(home, 'code', 'proj');
      await fs.ensureDir(path.join(home, '.thonnas'));
      await fs.ensureDir(path.join(project, '.thonnas'));
      await fs.ensureDir(path.join(project, 'components', 'a'));
      process.env.THONNAS_GLOBAL_HOME = home;
      expect(tryFindThonnasProjectRoot(path.join(project, 'components', 'a'))).toBe(project);
    });

    it('excludes a global root that also has a components directory', async () => {
      const home = path.join(tmpDir, 'home');
      await fs.ensureDir(path.join(home, '.thonnas'));
      await fs.ensureDir(path.join(home, 'components'));
      const cwd = path.join(home, 'sub');
      await fs.ensureDir(cwd);
      process.env.THONNAS_GLOBAL_HOME = home;
      expect(tryFindThonnasProjectRoot(cwd)).toBeNull();
    });

    it('tryFind also accepts a project whose only marker is thonnas-package.json with package_type project', async () => {
      const project = path.join(tmpDir, 'fresh');
      await fs.outputJson(path.join(project, 'thonnas-package.json'), { name: 'p', version: '1.0.0', thonnas: { package_type: 'project' } });
      const nested = path.join(project, 'src', 'deep');
      await fs.ensureDir(nested);
      expect(tryFindThonnasProjectRoot(nested)).toBe(project);
      // findThonnasProjectRoot keeps its old behavior (fallback to the start dir)
      expect(findThonnasProjectRoot(nested)).toBe(nested);
    });

    it('tryFind ignores a thonnas-package.json that is not a project manifest', async () => {
      const comp = path.join(tmpDir, 'loose');
      await fs.outputJson(path.join(comp, 'thonnas-package.json'), { name: 'c', version: '1.0.0', thonnas: { package_type: 'component' } });
      expect(tryFindThonnasProjectRoot(comp)).toBeNull();
    });

    it('a real marker wins over the manifest-only fallback', async () => {
      const outer = path.join(tmpDir, 'outer');
      await fs.ensureDir(path.join(outer, '.thonnas'));
      await fs.ensureDir(path.join(outer, 'components', 'a'));
      const inner = path.join(outer, 'inner');
      await fs.outputJson(path.join(inner, 'thonnas-package.json'), { name: 'p', version: '1.0.0', thonnas: { package_type: 'project' } });
      expect(tryFindThonnasProjectRoot(inner)).toBe(outer);
    });

    it('tryFind returns null when there is no marker anywhere', () => {
      const deep = path.join(tmpDir, 'x', 'y');
      fs.ensureDirSync(deep);
      expect(tryFindThonnasProjectRoot(deep)).toBeNull();
    });
  });
});

