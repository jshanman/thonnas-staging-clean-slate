/**
 * AC-2.4: the update set built from a CLI-made snapshot is byte-identical to one built from a
 * manually prepared checkout of the same tag (the old `git worktree add ../x-prev-<ver>` flow).
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { buildFileUpdatePatch } from '../../patch-diff';
import { Logger } from '../../logger';
import { acquire, resolveBaseline } from '../lifecycle';
import { GitFixture, hashTree } from './helpers/git-fixture';

describe('snapshot vs manual checkout equivalence', () => {
  let fx: GitFixture;

  beforeEach(() => {
    jest.spyOn(Logger, 'info').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    fx?.cleanup();
  });

  it('produces identical trees and identical update patches', async () => {
    fx = GitFixture.create();
    fx.release('1.0.0', '@thonnas/tm-fixture', {
      '.gitignore': '.thonnas/tmp/\n',
      'components/api/src/changed.ts': 'export const v = 1;\nexport const keep = true;\n',
      'components/api/src/removed.ts': 'export const gone = true;\n',
      'components/api/src/same.ts': 'export const same = 1;\n',
    });
    fx.tag('1.0.0', { annotated: true });
    fx.release('1.1.0', '@thonnas/tm-fixture', { 'components/api/src/changed.ts': 'export const v = 2;\nexport const keep = true;\n' });
    fs.removeSync(path.join(fx.dir, 'components/api/src/removed.ts'));
    fx.write('components/api/src/added.ts', 'export const added = 1;\n');
    fx.commit('work on 1.1.0');

    // CLI-made snapshot
    const req = {
      kind: 'module' as const,
      buildRoot: fx.dir,
      packageName: '@thonnas/tm-fixture',
      unscopedName: 'tm-fixture',
      currentVersion: '1.1.0',
      quiet: true,
    };
    const handle = await acquire(await resolveBaseline(req), req);

    // Manual checkout of the same tag (the old workflow)
    const manual = fx.cloneFull();
    fx.git(['checkout', '-q', '1.0.0'], manual);

    expect(hashTree(handle.path!)).toEqual(hashTree(manual));

    const rels = [
      'components/api/src/changed.ts',
      'components/api/src/removed.ts',
      'components/api/src/same.ts',
      'components/api/src/added.ts',
    ];
    const read = (root: string, rel: string): string | null => {
      const p = path.join(root, rel);
      return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
    };
    for (const rel of rels) {
      const current = read(fx.dir, rel);
      const fromSnapshot = await buildFileUpdatePatch({
        targetPath: rel,
        currentContent: current,
        previousContent: read(handle.path!, rel),
      });
      const fromManual = await buildFileUpdatePatch({
        targetPath: rel,
        currentContent: current,
        previousContent: read(manual, rel),
      });
      expect(fromSnapshot).toEqual(fromManual);
    }

    // Sanity: the fixture really exercises diff, add and delete.
    const ops = await Promise.all(
      rels.map(async (rel) =>
        (await buildFileUpdatePatch({
          targetPath: rel,
          currentContent: read(fx.dir, rel),
          previousContent: read(handle.path!, rel),
        }))?.operation ?? 'unchanged',
      ),
    );
    expect(ops).toEqual(['diff', 'delete', 'unchanged', 'add']);

    await handle.release(true);
  });
});

