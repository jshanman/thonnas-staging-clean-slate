/**
 * resolveExplicitRef against real git repositories.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { BaselineUnresolvedError } from '../../errors';
import { resolveExplicitRef } from '../ref-resolver';
import { GitFixture } from './helpers/git-fixture';

const ctx = { packageName: '@thonnas/tm-fixture', unscopedName: 'tm-fixture' };

describe('resolveExplicitRef (real git)', () => {
  let fx: GitFixture;
  afterEach(() => fx?.cleanup());

  it.each(['1.0.0', 'v1.0.0', '@thonnas/tm-fixture@1.0.0', 'tm-fixture-1.0.0'])(
    'resolves a version through tag form %s',
    async (tagName) => {
      fx = GitFixture.create();
      const c1 = fx.release('1.0.0');
      fx.tag(tagName, { annotated: true });
      fx.release('1.1.0');
      const plan = await resolveExplicitRef(fx.dir, '1.0.0', ctx);
      expect(plan).toMatchObject({ source: 'ref', ref: '1.0.0', commit: c1, tag: tagName, tagVersion: '1.0.0', subpath: '' });
    },
  );

  it('peels an annotated tag to its commit', async () => {
    fx = GitFixture.create();
    const c1 = fx.release('1.0.0');
    fx.tag('release-one', { annotated: true });
    fx.release('1.1.0');
    const plan = await resolveExplicitRef(fx.dir, 'release-one', ctx);
    expect(plan.commit).toBe(c1);
    expect(plan.tag).toBeUndefined();
  });

  it('resolves a branch name', async () => {
    fx = GitFixture.create();
    const c1 = fx.release('1.0.0');
    fx.git(['branch', 'old-line']);
    fx.release('1.1.0');
    expect((await resolveExplicitRef(fx.dir, 'old-line', ctx)).commit).toBe(c1);
  });

  it('resolves full and short SHAs', async () => {
    fx = GitFixture.create();
    const c1 = fx.release('1.0.0');
    fx.release('1.1.0');
    expect((await resolveExplicitRef(fx.dir, c1, ctx)).commit).toBe(c1);
    expect((await resolveExplicitRef(fx.dir, c1.slice(0, 10), ctx)).commit).toBe(c1);
  });

  it('falls back to a git ref when a version matches no tag', async () => {
    fx = GitFixture.create();
    const c1 = fx.release('1.0.0');
    fx.git(['branch', '2.0.0']); // a branch literally named like a version
    fx.release('1.1.0');
    const plan = await resolveExplicitRef(fx.dir, '2.0.0', ctx);
    expect(plan.commit).toBe(c1);
    expect(plan.tag).toBeUndefined();
  });

  it('prefers the release tag over a branch with the same version name', async () => {
    fx = GitFixture.create();
    const c1 = fx.release('1.0.0');
    fx.tag('1.0.0');
    const c2 = fx.release('1.1.0');
    fx.git(['branch', '1.0.0-branch']);
    fx.git(['branch', '1.0.0', c2]);
    const plan = await resolveExplicitRef(fx.dir, '1.0.0', ctx);
    expect(plan.commit).toBe(c1);
    expect(plan.tag).toBe('1.0.0');
  });

  it('names the version lookups and the ref lookup for an unknown version', async () => {
    fx = GitFixture.create();
    fx.release('1.0.0');
    const err = (await resolveExplicitRef(fx.dir, '9.9.9', ctx).catch((e) => e)) as BaselineUnresolvedError;
    expect(err).toBeInstanceOf(BaselineUnresolvedError);
    expect(err.reason).toBe('ref-not-found');
    expect(err.exitCode).toBe(3);
    expect(err.message).toContain('release tag for version 9.9.9');
    expect(err.message).toContain('tm-fixture-9.9.9');
    expect(err.message).toContain('git ref "9.9.9"');
  });

  it('fails for an unknown non-version ref naming only the ref lookup', async () => {
    fx = GitFixture.create();
    fx.release('1.0.0');
    const err = (await resolveExplicitRef(fx.dir, 'no-such-branch', ctx).catch((e) => e)) as BaselineUnresolvedError;
    expect(err.reason).toBe('ref-not-found');
    expect(err.message).toContain('git ref "no-such-branch"');
    expect(err.message).not.toContain('release tag for version');
  });

  it('rejects a value that could be read as an option', async () => {
    fx = GitFixture.create();
    fx.release('1.0.0');
    await expect(resolveExplicitRef(fx.dir, '--output=/tmp/x', ctx)).rejects.toThrow(/must not start with "-"/);
  });

  it('passes shell metacharacters as data and runs nothing', async () => {
    fx = GitFixture.create();
    fx.release('1.0.0');
    const marker = path.join(fx.dir, 'pwned');
    const value = `x; touch ${marker.split(path.sep).join('/')} #`;
    const err = (await resolveExplicitRef(fx.dir, value, ctx).catch((e) => e)) as BaselineUnresolvedError;
    expect(err.reason).toBe('ref-not-found');
    expect(fs.existsSync(marker)).toBe(false);
  });

  it('fails with not-git outside a repository', async () => {
    const { dir, cleanup } = GitFixture.plainDir();
    try {
      const err = (await resolveExplicitRef(dir, '1.0.0', ctx).catch((e) => e)) as BaselineUnresolvedError;
      expect(err.reason).toBe('not-git');
    } finally {
      cleanup();
    }
  });

  it('fails with package-not-at-baseline for a ref that predates the package folder (tag and plain ref)', async () => {
    fx = GitFixture.create();
    fx.commit('seed', { 'seed.txt': 'x' });
    fx.tag('0.9.0');
    fx.commit('add package', { 'modules/tm-fixture/thonnas-package.json': '{"name":"x","version":"1.0.0"}' });
    const root = path.join(fx.dir, 'modules', 'tm-fixture');

    const viaTag = await resolveExplicitRef(root, '0.9.0', ctx).then(() => null, (e) => e);
    expect(viaTag).toBeInstanceOf(BaselineUnresolvedError);
    expect(viaTag).toMatchObject({ reason: 'package-not-at-baseline', exitCode: 3 });
    expect(viaTag.message).toContain('Release tag "0.9.0"');
    expect(viaTag.message).toContain('modules/tm-fixture');
    expect(viaTag.message).toContain('--no-update-set');

    const viaRef = await resolveExplicitRef(root, 'HEAD~1', ctx).then(() => null, (e) => e);
    expect(viaRef).toMatchObject({ reason: 'package-not-at-baseline' });
    expect(viaRef.message).toContain('Ref "HEAD~1"');
  });

  it('still resolves a ref at the repo root even when no subfolder exists (empty subpath is never checked)', async () => {
    fx = GitFixture.create();
    fx.commit('seed', { 'seed.txt': 'x' });
    const plan = await resolveExplicitRef(fx.dir, 'HEAD', ctx);
    expect(plan.subpath).toBe('');
  });

  it('works from a build root that is a subfolder of the repository', async () => {
    fx = GitFixture.create();
    const c1 = fx.release('1.0.0', '@thonnas/tm-fixture', { 'modules/tm-fixture/thonnas-package.json': '{"name":"@thonnas/tm-fixture","version":"1.0.0"}\n' });
    fx.tag('tm-fixture-1.0.0');
    fx.release('1.1.0');
    const sub = path.join(fx.dir, 'modules', 'tm-fixture');
    const plan = await resolveExplicitRef(sub, '1.0.0', ctx);
    expect(plan.commit).toBe(c1);
    expect(plan.subpath).toBe('modules/tm-fixture');
  });

  it('resolves a ref in a shallow clone (no full-history requirement)', async () => {
    fx = GitFixture.create();
    fx.release('1.0.0');
    const head = fx.release('1.1.0');
    const shallow = fx.cloneShallow();
    expect((await resolveExplicitRef(shallow, 'HEAD', ctx)).commit).toBe(head);
  });
});

