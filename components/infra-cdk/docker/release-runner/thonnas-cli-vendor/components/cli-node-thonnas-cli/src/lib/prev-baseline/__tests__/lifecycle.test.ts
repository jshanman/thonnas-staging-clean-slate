/**
 * resolveBaseline / acquire / release (real git).
 */

import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { BaselineUnresolvedError } from '../../errors';
import { Logger } from '../../logger';
import {
  acquire,
  BASELINE_MARKER_FILE,
  BASELINE_TMP_SUBDIR,
  resolveBaseline,
} from '../lifecycle';
import type { BaselineRequest } from '../types';
import { GitFixture } from './helpers/git-fixture';

function request(fx: GitFixture, overrides: Partial<BaselineRequest> = {}): BaselineRequest {
  return {
    kind: 'module',
    buildRoot: fx.dir,
    packageName: '@thonnas/tm-fixture',
    unscopedName: 'tm-fixture',
    currentVersion: '0.2.0',
    quiet: true,
    ...overrides,
  };
}

/** A repo with tag 0.1.0 on the first release, then a second release (the one being built). */
function releasedRepo(opts: { gitignore?: boolean } = {}): GitFixture {
  const fx = GitFixture.create();
  fx.release('0.1.0', '@thonnas/tm-fixture', {
    'src/a.txt': 'one\n',
    ...(opts.gitignore === false ? {} : { '.gitignore': '.thonnas/tmp/\n' }),
  });
  fx.tag('0.1.0', { annotated: true });
  fx.release('0.2.0', '@thonnas/tm-fixture', { 'src/a.txt': 'two\n' });
  return fx;
}

describe('prev-baseline lifecycle (real git)', () => {
  let fx: GitFixture;
  let infoSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    infoSpy = jest.spyOn(Logger, 'info').mockImplementation(() => undefined);
    warnSpy = jest.spyOn(Logger, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    fx?.cleanup();
  });

  describe('resolveBaseline', () => {
    it('returns none for --no-update-set without touching git', async () => {
      const plan = await resolveBaseline({
        kind: 'module',
        buildRoot: path.join(os.tmpdir(), 'does-not-exist-' + Date.now()),
        packageName: 'p',
        unscopedName: 'p',
        currentVersion: '1.0.0',
        noUpdateSet: true,
      });
      expect(plan).toEqual({ source: 'none' });
    });

    it('returns the resolved path for --prev-version', async () => {
      fx = releasedRepo();
      const plan = await resolveBaseline(request(fx, { prevVersionPath: 'some/where' }));
      expect(plan).toEqual({ source: 'path', path: path.resolve('some/where') });
    });

    it('warns when versions after the chosen tag have no tag, unless quiet', async () => {
      fx = GitFixture.create();
      fx.release('0.1.0', '@thonnas/tm-fixture');
      fx.tag('0.1.0');
      fx.release('0.1.1', '@thonnas/tm-fixture');
      fx.release('0.2.0', '@thonnas/tm-fixture');

      const plan = await resolveBaseline(request(fx, { quiet: false }));
      expect(plan).toMatchObject({ source: 'tag', version: '0.1.0', untaggedBetween: ['0.1.1'] });
      const msg = warnSpy.mock.calls.map((c) => String(c[0])).join('\n');
      expect(msg).toContain('may be stale');
      expect(msg).toContain('0.1.1');
      expect(msg).toContain('git fetch --tags');
      expect(msg).toContain('--prev-ref');

      warnSpy.mockClear();
      await resolveBaseline(request(fx, { quiet: true }));
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it('summarises long lists of untagged versions', async () => {
      fx = GitFixture.create();
      fx.release('0.1.0', '@thonnas/tm-fixture');
      fx.tag('0.1.0');
      for (let i = 1; i <= 7; i++) fx.release(`0.1.${i}`, '@thonnas/tm-fixture');
      await resolveBaseline(request(fx, { quiet: false, currentVersion: '0.2.0' }));
      const msg = warnSpy.mock.calls.map((c) => String(c[0])).join('\n');
      expect(msg).toContain('(+2 more)');
    });

    it('stays silent when the tag is the immediately previous release', async () => {
      fx = releasedRepo();
      await resolveBaseline(request(fx, { quiet: false }));
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it('returns a tag plan by default and creates nothing', async () => {
      fx = releasedRepo();
      const before = fs.readdirSync(fx.dir).sort();
      const plan = await resolveBaseline(request(fx));
      expect(plan).toMatchObject({ source: 'tag', tag: '0.1.0', version: '0.1.0' });
      expect(fs.readdirSync(fx.dir).sort()).toEqual(before);
    });
  });

  describe('acquire (tag)', () => {
    it('snapshots the previous release under .thonnas/tmp/prev-baseline with a marker outside the tree', async () => {
      fx = releasedRepo();
      const req = request(fx);
      const handle = await acquire(await resolveBaseline(req), req);

      expect(handle.source).toBe('tag');
      expect(handle.owned).toBe(true);
      expect(handle.version).toBe('0.1.0');
      expect(handle.tag).toBe('0.1.0');

      const treeDir = handle.path!;
      const ownerDir = path.dirname(treeDir);
      expect(path.dirname(ownerDir)).toBe(path.join(fx.dir, BASELINE_TMP_SUBDIR));
      expect(path.basename(treeDir)).toBe('tree');
      expect(await fs.readFile(path.join(treeDir, 'src', 'a.txt'), 'utf8')).toBe('one\n');

      // The marker must never appear as a file of the previous version.
      expect(await fs.pathExists(path.join(treeDir, BASELINE_MARKER_FILE))).toBe(false);
      const marker = await fs.readJson(path.join(ownerDir, BASELINE_MARKER_FILE));
      expect(marker).toMatchObject({ schema: 1, pid: process.pid, version: '0.1.0', commit: handle.commit });

      await handle.release(true);
    });

    it('logs version, tag and short commit unless quiet', async () => {
      fx = releasedRepo();
      const req = request(fx, { quiet: false });
      const handle = await acquire(await resolveBaseline(req), req);
      const line = infoSpy.mock.calls.map((c) => String(c[0])).find((l) => l.startsWith('Baseline:'));
      expect(line).toBe(`Baseline: 0.1.0 (tag 0.1.0 @ ${handle.commit!.slice(0, 7)}) at ${handle.path}`);
      await handle.release(true);

      infoSpy.mockClear();
      const quietReq = request(fx, { quiet: true });
      const quietHandle = await acquire(await resolveBaseline(quietReq), quietReq);
      expect(infoSpy).not.toHaveBeenCalled();
      await quietHandle.release(true);
    });

    it('gives every acquire its own directory', async () => {
      fx = releasedRepo();
      const req = request(fx);
      const plan = await resolveBaseline(req);
      const a = await acquire(plan, req);
      const b = await acquire(plan, req);
      expect(a.path).not.toBe(b.path);
      await a.release(true);
      await b.release(true);
    });

    it('leaves no entries beside the repo and no worktree registrations', async () => {
      fx = releasedRepo();
      const parent = path.dirname(fx.dir);
      const stem = path.basename(fx.dir);
      const siblingsBefore = fs.readdirSync(parent).filter((n) => n.includes(stem)).sort();
      const worktreesBefore = fx.git(['worktree', 'list']);

      const req = request(fx);
      const handle = await acquire(await resolveBaseline(req), req);
      await handle.release(true);

      expect(fs.readdirSync(parent).filter((n) => n.includes(stem)).sort()).toEqual(siblingsBefore);
      expect(fx.git(['worktree', 'list'])).toBe(worktreesBefore);
    });
  });

  describe('release', () => {
    it('removes an owned snapshot (and the empty temp root) on success', async () => {
      fx = releasedRepo();
      const req = request(fx);
      const handle = await acquire(await resolveBaseline(req), req);
      const ownerDir = path.dirname(handle.path!);
      await handle.release(true);
      expect(await fs.pathExists(ownerDir)).toBe(false);
      expect(await fs.pathExists(path.join(fx.dir, BASELINE_TMP_SUBDIR))).toBe(false);
    });

    it('keeps the snapshot on failure', async () => {
      fx = releasedRepo();
      const req = request(fx);
      const handle = await acquire(await resolveBaseline(req), req);
      await handle.release(false);
      expect(await fs.pathExists(handle.path!)).toBe(true);
      await fs.remove(path.dirname(handle.path!));
    });

    it('does not delete a directory that has lost its marker', async () => {
      fx = releasedRepo();
      const req = request(fx);
      const handle = await acquire(await resolveBaseline(req), req);
      const ownerDir = path.dirname(handle.path!);
      await fs.remove(path.join(ownerDir, BASELINE_MARKER_FILE));
      await handle.release(true);
      expect(await fs.pathExists(ownerDir)).toBe(true);
    });

    it('keeps the shared temp root while another snapshot is still present', async () => {
      fx = releasedRepo();
      const req = request(fx);
      const plan = await resolveBaseline(req);
      const a = await acquire(plan, req);
      const b = await acquire(plan, req);
      await a.release(true);
      expect(await fs.pathExists(path.dirname(b.path!))).toBe(true);
      await b.release(true);
      expect(await fs.pathExists(path.join(fx.dir, BASELINE_TMP_SUBDIR))).toBe(false);
    });

    it('never touches a user-supplied --prev-version path', async () => {
      fx = releasedRepo();
      const mine = fs.mkdtempSync(path.join(os.tmpdir(), 'mine-'));
      fs.writeFileSync(path.join(mine, 'keep.txt'), 'keep');
      try {
        const req = request(fx, { prevVersionPath: mine });
        const handle = await acquire(await resolveBaseline(req), req);
        expect(handle).toMatchObject({ source: 'path', owned: false, path: path.resolve(mine) });
        await handle.release(true);
        expect(await fs.pathExists(path.join(mine, 'keep.txt'))).toBe(true);
      } finally {
        fs.removeSync(mine);
      }
    });

    it('returns an inert handle for --no-update-set', async () => {
      fx = releasedRepo();
      const req = request(fx, { noUpdateSet: true });
      const handle = await acquire(await resolveBaseline(req), req);
      expect(handle).toMatchObject({ source: 'none', owned: false });
      expect(handle.path).toBeUndefined();
      await expect(handle.release(true)).resolves.toBeUndefined();
    });
  });

  describe('version guard (AC-1.7)', () => {
    it('fails naming both versions when the tag points at a different version', async () => {
      fx = GitFixture.create();
      fx.release('0.0.5');
      fx.tag('0.1.0'); // mis-pointed: tag says 0.1.0 but the tree says 0.0.5
      fx.release('0.2.0');
      const req = request(fx);

      const err = await acquire(await resolveBaseline(req), req).catch((e) => e);
      expect(err).toBeInstanceOf(BaselineUnresolvedError);
      expect(err.reason).toBe('version-mismatch');
      expect(err.message).toContain('0.1.0');
      expect(err.message).toContain('0.0.5');
      // The failed snapshot is cleaned up.
      expect(await fs.pathExists(path.join(fx.dir, BASELINE_TMP_SUBDIR))).toBe(false);
    });

    it('fails when the tagged tree has no thonnas-package.json', async () => {
      fx = GitFixture.create();
      fx.commit('no manifest yet', { 'a.txt': 'a\n' });
      fx.tag('0.1.0');
      fx.release('0.2.0');
      const req = request(fx);
      const err = await acquire(await resolveBaseline(req), req).catch((e) => e);
      expect(err).toBeInstanceOf(BaselineUnresolvedError);
      expect(err.message).toContain('(missing)');
    });
  });

  describe('acquire (ref)', () => {
    it('builds a snapshot from a version ref equal to the tag tree', async () => {
      fx = releasedRepo();
      const req = request(fx, { prevRef: '0.1.0' });
      const plan = await resolveBaseline(req);
      expect(plan).toMatchObject({ source: 'ref', tag: '0.1.0', tagVersion: '0.1.0' });
      const handle = await acquire(plan, req);
      expect(handle.source).toBe('ref');
      expect(handle.version).toBe('0.1.0');
      expect(handle.ownerDir).toBe(path.dirname(handle.path!));
      expect(fs.readFileSync(path.join(handle.path!, 'src', 'a.txt'), 'utf8')).toBe('one\n');
      await handle.release(true);
      expect(await fs.pathExists(path.join(fx.dir, BASELINE_TMP_SUBDIR))).toBe(false);
    });

    it('builds from a branch ref and reads the version from the snapshot', async () => {
      fx = releasedRepo();
      fx.git(['branch', 'legacy', fx.git(['rev-parse', '0.1.0^{commit}'])]);
      const req = request(fx, { prevRef: 'legacy' });
      const handle = await acquire(await resolveBaseline(req), req);
      expect(handle).toMatchObject({ source: 'ref', version: '0.1.0', owned: true });
      await handle.release(true);
    });

    it('warns (does not fail) when the tag version and manifest version differ', async () => {
      fx = GitFixture.create();
      fx.release('0.1.5', '@thonnas/tm-fixture', { '.gitignore': '.thonnas/tmp/\n' });
      fx.tag('0.1.0'); // mis-pointed on purpose
      fx.release('0.2.0', '@thonnas/tm-fixture');
      const req = request(fx, { prevRef: '0.1.0', quiet: false });
      const handle = await acquire(await resolveBaseline(req), req);
      expect(handle.version).toBe('0.1.5');
      expect(warnSpy.mock.calls.map((c) => String(c[0])).join('\n')).toContain('says version 0.1.0');
      await handle.release(true);
    });

    it('fails with an exit-code-3 error when the ref has no manifest', async () => {
      fx = GitFixture.create();
      fx.commit('no manifest', { 'a.txt': 'x\n' });
      fx.release('0.2.0', '@thonnas/tm-fixture');
      const req = request(fx, { prevRef: fx.git(['rev-list', '--max-parents=0', 'HEAD']) });
      const err = (await acquire(await resolveBaseline(req), req).catch((e) => e)) as BaselineUnresolvedError;
      expect(err).toBeInstanceOf(BaselineUnresolvedError);
      expect(err.reason).toBe('ref-no-version');
      expect(err.exitCode).toBe(3);
      expect(await fs.pathExists(path.join(fx.dir, BASELINE_TMP_SUBDIR))).toBe(false);
    });

    it('warns when the baseline version is not lower than the version being built', async () => {
      fx = releasedRepo();
      const req = request(fx, { prevRef: '0.1.0', currentVersion: '0.1.0', quiet: false });
      const handle = await acquire(await resolveBaseline(req), req);
      expect(warnSpy.mock.calls.map((c) => String(c[0])).join('\n')).toContain('not lower than');
      await handle.release(true);
    });

    it('rejects an empty --prev-ref instead of falling back to auto-detection', async () => {
      fx = releasedRepo();
      await expect(resolveBaseline(request(fx, { prevRef: '' }))).rejects.toThrow(/must not be empty/);
    });

    it('reports the snapshot path in normal output (AC-2.7)', async () => {
      fx = releasedRepo();
      const req = request(fx, { prevRef: '0.1.0', quiet: false });
      const handle = await acquire(await resolveBaseline(req), req);
      const lines = infoSpy.mock.calls.map((c) => String(c[0]));
      expect(lines.some((l) => l.startsWith('Baseline: 0.1.0') && l.includes(handle.path!))).toBe(true);
      await handle.release(true);
    });

    it('gives each run its own directory', async () => {
      fx = releasedRepo();
      const req = request(fx, { prevRef: '0.1.0' });
      const a = await acquire(await resolveBaseline(req), req);
      const b = await acquire(await resolveBaseline(req), req);
      expect(a.ownerDir).not.toBe(b.ownerDir);
      await a.release(true);
      await b.release(true);
    });
  });

  describe('sweep and retained baselines', () => {
    const marker = (pid: number) => ({
      schema: 1,
      pid,
      createdAt: new Date().toISOString(),
      packageName: 'x',
      version: '0.0.1',
      commit: 'a'.repeat(40),
    });

    it('removes a stale directory from an earlier run at the start of the next build', async () => {
      fx = releasedRepo();
      const stale = path.join(fx.dir, BASELINE_TMP_SUBDIR, 'tm-fixture-0.0.1-9999999-dead');
      fs.ensureDirSync(path.join(stale, 'tree'));
      fs.writeJsonSync(path.join(stale, BASELINE_MARKER_FILE), marker(9999999));
      const req = request(fx);
      const handle = await acquire(await resolveBaseline(req), req);
      expect(await fs.pathExists(stale)).toBe(false);
      await handle.release(true);
    });

    it('keeps a concurrent live run directory (AC-8.3)', async () => {
      fx = releasedRepo();
      const live = path.join(fx.dir, BASELINE_TMP_SUBDIR, 'tm-fixture-0.1.0-live');
      fs.ensureDirSync(path.join(live, 'tree'));
      fs.writeJsonSync(path.join(live, BASELINE_MARKER_FILE), marker(process.ppid));
      const req = request(fx);
      const handle = await acquire(await resolveBaseline(req), req);
      expect(await fs.pathExists(live)).toBe(true);
      await handle.release(true);
      expect(await fs.pathExists(live)).toBe(true);
    });

    it('a failed build keeps its baseline and the next build removes it', async () => {
      fx = releasedRepo();
      const req = request(fx);
      const first = await acquire(await resolveBaseline(req), req);
      await first.release(false);
      expect(await fs.pathExists(first.ownerDir!)).toBe(true);
      // Simulate the failed run having exited: make its recorded pid dead.
      const markerPath = path.join(first.ownerDir!, BASELINE_MARKER_FILE);
      fs.writeJsonSync(markerPath, { ...fs.readJsonSync(markerPath), pid: 9999999 });
      const second = await acquire(await resolveBaseline(req), req);
      expect(await fs.pathExists(first.ownerDir!)).toBe(false);
      await second.release(true);
    });
  });

  describe('git-ignore warning', () => {
    it('warns when .thonnas/tmp is not ignored', async () => {
      fx = releasedRepo({ gitignore: false });
      const req = request(fx, { quiet: false });
      const handle = await acquire(await resolveBaseline(req), req);
      expect(warnSpy.mock.calls.some((c) => String(c[0]).includes('not git-ignored'))).toBe(true);
      await handle.release(true);
    });

    it('stays silent when it is ignored', async () => {
      fx = releasedRepo();
      const req = request(fx, { quiet: false });
      const handle = await acquire(await resolveBaseline(req), req);
      expect(warnSpy).not.toHaveBeenCalled();
      await handle.release(true);
    });

    it('does not warn when quiet, even if not ignored', async () => {
      fx = releasedRepo({ gitignore: false });
      const req = request(fx, { quiet: true });
      const handle = await acquire(await resolveBaseline(req), req);
      expect(warnSpy).not.toHaveBeenCalled();
      await handle.release(true);
    });
  });
});

