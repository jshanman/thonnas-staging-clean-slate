/**
 * resolvePreviousTag against real git repositories.
 */

import { BaselineUnresolvedError } from '../../errors';
import { resolvePreviousTag } from '../tag-resolver';
import { GitFixture } from './helpers/git-fixture';

const ctx = { packageName: '@thonnas/tm-fixture', unscopedName: 'tm-fixture' };

describe('resolvePreviousTag (real git)', () => {
  let fx: GitFixture;
  afterEach(() => fx?.cleanup());

  const expectReason = async (p: Promise<unknown>, reason: string) => {
    const err = await p.catch((e) => e);
    expect(err).toBeInstanceOf(BaselineUnresolvedError);
    expect((err as BaselineUnresolvedError).reason).toBe(reason);
    return err as BaselineUnresolvedError;
  };

  it('resolves an annotated tag to the commit it points at', async () => {
    fx = GitFixture.create();
    const c1 = fx.release('0.1.0');
    fx.tag('0.1.0', { annotated: true });
    fx.release('0.2.0');

    const plan = await resolvePreviousTag(fx.dir, '0.2.0', ctx);
    expect(plan).toMatchObject({ source: 'tag', tag: '0.1.0', version: '0.1.0', commit: c1, subpath: '' });
    // Peeled: the commit id, not the tag object id.
    expect(fx.git(['rev-parse', '0.1.0'])).not.toBe(c1);
  });

  it('resolves a lightweight tag', async () => {
    fx = GitFixture.create();
    const c1 = fx.release('1.0.0');
    fx.tag('v1.0.0');
    fx.release('1.1.0');
    const plan = await resolvePreviousTag(fx.dir, '1.1.0', ctx);
    expect(plan.commit).toBe(c1);
    expect(plan.tag).toBe('v1.0.0');
  });

  it.each(['1.0.0', 'v1.0.0', '@thonnas/tm-fixture@1.0.0', 'tm-fixture-1.0.0'])('accepts tag form %s', async (tagName) => {
    fx = GitFixture.create();
    const c1 = fx.release('1.0.0');
    fx.tag(tagName, { annotated: true });
    fx.release('1.1.0');
    expect((await resolvePreviousTag(fx.dir, '1.1.0', ctx)).commit).toBe(c1);
  });

  it('chooses the highest lower tag among many, ignoring tags at or above the current version', async () => {
    fx = GitFixture.create();
    fx.release('0.2.0-beta.8');
    fx.tag('0.2.0-beta.8');
    const c9 = fx.release('0.2.0-beta.9');
    fx.tag('0.2.0-beta.9');
    fx.release('0.2.0-beta.10');
    fx.tag('0.2.0-beta.10');
    fx.release('0.2.0-beta.11');
    fx.tag('0.2.0-beta.11');
    fx.tag('latest');

    const plan = await resolvePreviousTag(fx.dir, '0.2.0-beta.10', ctx);
    expect(plan.version).toBe('0.2.0-beta.9');
    expect(plan.commit).toBe(c9);
  });

  it('fails with no-previous-tag when there are no tags (first release)', async () => {
    fx = GitFixture.create();
    fx.release('0.1.0');
    const err = await expectReason(resolvePreviousTag(fx.dir, '0.1.0', ctx), 'no-previous-tag');
    expect(err.message).toContain('--no-update-set');
    expect(err.message).toContain('git fetch --tags');
  });

  it('fails with no-previous-tag when only the current version is tagged', async () => {
    fx = GitFixture.create();
    fx.release('0.1.0');
    fx.tag('0.1.0');
    await expectReason(resolvePreviousTag(fx.dir, '0.1.0', ctx), 'no-previous-tag');
  });

  it('fails with invalid-version when the current version is not semver', async () => {
    fx = GitFixture.create();
    fx.release('0.1.0');
    await expectReason(resolvePreviousTag(fx.dir, 'banana', ctx), 'invalid-version');
  });

  it('fails with not-git outside a repository', async () => {
    const plain = GitFixture.plainDir();
    try {
      await expectReason(resolvePreviousTag(plain.dir, '1.0.0', ctx), 'not-git');
    } finally {
      plain.cleanup();
    }
  });

  it('fails with shallow in a depth-1 clone', async () => {
    fx = GitFixture.create();
    fx.release('1.0.0');
    fx.tag('1.0.0');
    fx.release('1.1.0');
    const shallow = fx.cloneShallow();
    const err = await expectReason(resolvePreviousTag(shallow, '1.1.0', ctx), 'shallow');
    expect(err.message).toContain('--unshallow');
  });

  it('fails with tag-unreachable when the tag is not an ancestor of HEAD', async () => {
    fx = GitFixture.create();
    fx.release('1.0.0');
    const base = fx.head();
    fx.git(['checkout', '-q', '-b', 'side']);
    fx.release('0.9.0');
    fx.tag('0.9.0');
    fx.git(['checkout', '-q', base]);
    fx.git(['checkout', '-q', '-B', 'main2']);
    fx.release('1.1.0');
    const err = await expectReason(resolvePreviousTag(fx.dir, '1.1.0', ctx), 'tag-unreachable');
    expect(err.message).toContain('0.9.0');
  });

  it('reports the build root subpath when run inside a subfolder', async () => {
    fx = GitFixture.create();
    fx.commit('init', { 'pkg/a/thonnas-package.json': '{"name":"x","version":"1.0.0"}' });
    fx.tag('1.0.0');
    fx.commit('more', { 'pkg/a/file.txt': 'x' });
    const plan = await resolvePreviousTag(`${fx.dir}/pkg/a`, '1.1.0', ctx);
    expect(plan.subpath).toBe('pkg/a');
  });

  it('fails with package-not-at-baseline when the chosen tag predates the package folder', async () => {
    fx = GitFixture.create();
    fx.commit('seed', { 'seed.txt': 'x' });
    fx.tag('0.9.0');
    fx.commit('add package', { 'pkg/a/thonnas-package.json': '{"name":"x","version":"1.0.0"}' });
    await expect(resolvePreviousTag(`${fx.dir}/pkg/a`, '1.0.0', ctx)).rejects.toMatchObject({
      reason: 'package-not-at-baseline',
      exitCode: 3,
      message: expect.stringContaining('pkg/a'),
    });
  });

  describe('stale-tag detection (versions after the chosen tag with no tag)', () => {
    it('reports nothing when the tag is the immediately previous release (normal CI shape)', async () => {
      fx = GitFixture.create();
      fx.release('0.2.0-beta.23');
      fx.tag('0.2.0-beta.23', { annotated: true });
      fx.release('0.2.0-beta.24');
      const plan = await resolvePreviousTag(fx.dir, '0.2.0-beta.24', ctx);
      expect(plan.untaggedBetween).toEqual([]);
    });

    it('lists untagged versions committed between a stale tag and HEAD (the stale-clone case)', async () => {
      fx = GitFixture.create();
      fx.release('0.2.0-beta.2');
      fx.tag('0.2.0-beta.2');
      fx.release('0.2.0-beta.3');
      fx.commit('some work');
      fx.release('0.2.0-beta.4');
      fx.release('0.2.0-beta.5');
      const plan = await resolvePreviousTag(fx.dir, '0.2.0-beta.5', ctx);
      expect(plan.tag).toBe('0.2.0-beta.2');
      expect(plan.untaggedBetween).toEqual(['0.2.0-beta.3', '0.2.0-beta.4']);
    });

    it('does not count the built version, the tag version, or versions outside the range', async () => {
      fx = GitFixture.create();
      fx.release('1.0.0');
      fx.tag('1.0.0');
      fx.release('1.0.0'); // same version re-committed
      fx.release('1.1.0');
      fx.release('9.9.9'); // above the build version: ignored
      const plan = await resolvePreviousTag(fx.dir, '1.1.0', ctx);
      expect(plan.untaggedBetween).toEqual([]);
    });

    it('ignores commits whose manifest is not valid JSON', async () => {
      fx = GitFixture.create();
      fx.release('1.0.0');
      fx.tag('1.0.0');
      fx.commit('broken manifest', { 'thonnas-package.json': '{ "version": ' });
      fx.release('1.1.0');
      const plan = await resolvePreviousTag(fx.dir, '1.1.0', ctx);
      expect(plan.untaggedBetween).toEqual([]);
    });

    it('reads the package manifest of a subfolder build root', async () => {
      fx = GitFixture.create();
      fx.commit('v1', { 'pkg/a/thonnas-package.json': '{"name":"x","version":"1.0.0"}' });
      fx.tag('1.0.0');
      fx.commit('v1.1', { 'pkg/a/thonnas-package.json': '{"name":"x","version":"1.1.0"}' });
      fx.commit('v1.2', { 'pkg/a/thonnas-package.json': '{"name":"x","version":"1.2.0"}' });
      const plan = await resolvePreviousTag(`${fx.dir}/pkg/a`, '1.2.0', ctx);
      expect(plan.untaggedBetween).toEqual(['1.1.0']);
    });
  });

  it('makes no network access (repository has no remotes)', async () => {
    fx = GitFixture.create();
    fx.release('1.0.0');
    fx.tag('1.0.0');
    fx.release('1.1.0');
    expect(fx.git(['remote'])).toBe('');
    await expect(resolvePreviousTag(fx.dir, '1.1.0', ctx)).resolves.toBeDefined();
  });
});

