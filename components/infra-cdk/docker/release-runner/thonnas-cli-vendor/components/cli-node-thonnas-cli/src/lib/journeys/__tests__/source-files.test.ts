import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { listUnitSourceFiles } from '../source-files';

describe('listUnitSourceFiles', () => {
  let root: string;

  async function touch(rel: string): Promise<void> {
    const p = path.join(root, rel);
    await fs.mkdirp(path.dirname(p));
    await fs.writeFile(p, '// x\n', 'utf8');
  }

  const rel = (files: string[]) => files.map((f) => path.relative(root, f).replace(/\\/g, '/'));

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'source-files-'));
    await touch('src/b.ts');
    await touch('src/a.ts');
    await touch('src/view.tsx');
    await touch('src/util.js');
    await touch('src/main.go');
    await touch('src/widget.dart');
    await touch('src/readme.md');
    await touch('src/mod.mjs');
    await touch('src/a.test.ts');
    await touch('src/a.spec.js');
    await touch('test/t.ts');
    await touch('tests/t.ts');
    await touch('src/__tests__/t.ts');
    await touch('node_modules/p/i.ts');
    await touch('dist/o.js');
    await touch('.hidden/h.ts');
    await touch('src/generated/g.ts');
    await touch('src/types.d.ts');
    await touch('src/thing_test.go');
  });

  afterEach(async () => {
    await fs.remove(root);
  });

  it('lists scanned extensions, skips tests/node_modules/dist/dot dirs, in sorted order', async () => {
    const files = rel(await listUnitSourceFiles(root));
    expect(files).toEqual([
      'src/a.ts',
      'src/b.ts',
      'src/generated/g.ts',
      'src/main.go',
      'src/thing_test.go',
      'src/types.d.ts',
      'src/util.js',
      'src/view.tsx',
      'src/widget.dart',
    ]);
  });

  it('honors extra excluded directories and suffixes', async () => {
    const files = rel(await listUnitSourceFiles(root, { extraExcludeDirs: ['generated'], extraExcludeSuffixes: ['_test.go', '.d.ts'] }));
    expect(files).toEqual(['src/a.ts', 'src/b.ts', 'src/main.go', 'src/util.js', 'src/view.tsx', 'src/widget.dart']);
  });

  it('returns an empty list for a missing directory and is deterministic across runs', async () => {
    expect(await listUnitSourceFiles(path.join(root, 'nope'))).toEqual([]);
    expect(await listUnitSourceFiles(root)).toEqual(await listUnitSourceFiles(root));
  });
});

