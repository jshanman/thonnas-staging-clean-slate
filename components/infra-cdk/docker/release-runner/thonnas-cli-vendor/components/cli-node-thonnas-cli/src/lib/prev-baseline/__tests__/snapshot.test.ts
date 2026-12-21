/**
 * createSnapshot: git archive piped into the safe extractor (real git).
 */

import { execFileSync } from 'child_process';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { createSnapshot } from '../snapshot';
import { GitFixture, hashTree } from './helpers/git-fixture';

describe('createSnapshot (real git)', () => {
  let fx: GitFixture;
  let out: string;

  beforeEach(() => {
    fx = GitFixture.create();
    out = fs.mkdtempSync(path.join(os.tmpdir(), 'snap-out-'));
  });

  afterEach(() => {
    fx.cleanup();
    fs.removeSync(out);
  });

  it('produces the same tree as checking out the tag in a second clone', async () => {
    fx.release('1.0.0', '@thonnas/tm-fixture', {
      'components/api/src/a.ts': 'export const a = 1;\n',
      'components/api/src/deep/b.ts': 'export const b = 2;\n',
      'README.md': '# readme\n',
    });
    const commit = fx.head();
    fx.tag('1.0.0', { annotated: true });
    fx.release('1.1.0', '@thonnas/tm-fixture', { 'components/api/src/a.ts': 'changed\n' });

    await createSnapshot({ commit, subpath: '', destDir: path.join(out, 'tree'), cwd: fx.dir });

    const clone = fx.cloneFull();
    fx.git(['checkout', '-q', '1.0.0'], clone);
    expect(hashTree(path.join(out, 'tree'))).toEqual(hashTree(clone));
  });

  it('archives only the requested subtree, rooted at the destination', async () => {
    fx.commit('init', {
      'pkg/a/thonnas-package.json': '{"name":"a","version":"1.0.0"}\n',
      'pkg/a/src/x.ts': 'x\n',
      'pkg/other/y.ts': 'y\n',
      'top.txt': 't\n',
    });
    await createSnapshot({ commit: fx.head(), subpath: 'pkg/a', destDir: path.join(out, 'tree'), cwd: fx.dir });

    const files = Object.keys(hashTree(path.join(out, 'tree'))).sort();
    expect(files).toEqual(['src/x.ts', 'thonnas-package.json']);
  });

  it('archives a subtree when git is run from inside that subfolder (component and lib builds)', async () => {
    fx.commit('init', {
      'components/api/thonnas-package.json': '{"name":"a","version":"1.0.0"}' + String.fromCharCode(10),
      'components/api/src/x.ts': 'x' + String.fromCharCode(10),
      'components/other/y.ts': 'y' + String.fromCharCode(10),
    });
    await createSnapshot({
      commit: fx.head(),
      subpath: 'components/api',
      destDir: path.join(out, 'tree'),
      cwd: path.join(fx.dir, 'components', 'api'),
    });

    const files = Object.keys(hashTree(path.join(out, 'tree'))).sort();
    expect(files).toEqual(['src/x.ts', 'thonnas-package.json']);
  });

  it('handles directory and destination names containing spaces', async () => {
    fx.commit('init', { 'dir with space/file name.txt': 'hello\n' });
    const dest = path.join(out, 'dest with space');
    await createSnapshot({ commit: fx.head(), subpath: '', destDir: dest, cwd: fx.dir });
    expect(await fs.readFile(path.join(dest, 'dir with space', 'file name.txt'), 'utf8')).toBe('hello\n');
  });

  it('does not extract symlink entries', async () => {
    fx.commit('init', { 'real.txt': 'ok\n' });
    // Add a symlink entry straight to the index so no OS symlink privilege is needed.
    const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], {
      cwd: fx.dir,
      input: '../outside',
      encoding: 'utf8',
    }).trim();
    fx.git(['update-index', '--add', '--cacheinfo', `120000,${blob},link-to-outside`]);
    fx.git(['commit', '-q', '-m', 'add symlink']);

    await createSnapshot({ commit: fx.head(), subpath: '', destDir: path.join(out, 'tree'), cwd: fx.dir });
    expect(await fs.pathExists(path.join(out, 'tree', 'real.txt'))).toBe(true);
    expect(await fs.pathExists(path.join(out, 'tree', 'link-to-outside'))).toBe(false);
  });

  it('reports git stderr when the commit does not exist', async () => {
    fx.commit('init', { 'a.txt': 'a\n' });
    const bogus = 'deadbeef'.repeat(5);
    await expect(
      createSnapshot({ commit: bogus, subpath: '', destDir: path.join(out, 'tree'), cwd: fx.dir }),
    ).rejects.toThrow(/git archive .* failed/);
  });

  it('fails when the subpath does not exist at that commit', async () => {
    fx.commit('init', { 'a.txt': 'a\n' });
    await expect(
      createSnapshot({ commit: fx.head(), subpath: 'no/such/dir', destDir: path.join(out, 'tree'), cwd: fx.dir }),
    ).rejects.toThrow(/git archive .* failed/);
  });

  it('refuses a commit value that looks like an option', async () => {
    await expect(
      createSnapshot({ commit: '--output=evil', subpath: '', destDir: path.join(out, 'tree'), cwd: fx.dir }),
    ).rejects.toThrow(/Invalid git commit/);
  });

  it('creates no worktree registration and no new refs', async () => {
    fx.commit('init', { 'a.txt': 'a\n' });
    const before = { wt: fx.git(['worktree', 'list']), refs: fx.git(['for-each-ref']) };
    await createSnapshot({ commit: fx.head(), subpath: '', destDir: path.join(out, 'tree'), cwd: fx.dir });
    expect(fx.git(['worktree', 'list'])).toBe(before.wt);
    expect(fx.git(['for-each-ref'])).toBe(before.refs);
  });
});

