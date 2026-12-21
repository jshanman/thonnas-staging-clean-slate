import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import {
  getRecordedLibDevLinkKeys,
  loadLibDevLinks,
  removeLibDevLinkEntry,
  setLibDevLinkEntry,
} from '../lib-dev-links-file';

describe('lib-dev-links-file', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-lib-dev-links-'));
  });

  afterEach(async () => {
    await fs.remove(tempDir);
  });

  it('treats a missing file as no recorded keys', async () => {
    const keys = await getRecordedLibDevLinkKeys(tempDir);
    expect(keys.size).toBe(0);
    const data = await loadLibDevLinks(tempDir);
    expect(data.lib_dev_links).toEqual({});
  });

  it('persists and removes dest-link records by key', async () => {
    await setLibDevLinkEntry(tempDir, 'sdk-thonnas', {
      source: '/src',
      worktree_path: '.thonnas/worktrees/sdk-thonnas',
      branch: 'worktrees/sdk',
      package_root: '.',
      linked_path: '.thonnas/libs/sdk-thonnas',
    });
    expect(await getRecordedLibDevLinkKeys(tempDir)).toEqual(new Set(['sdk-thonnas']));
    await removeLibDevLinkEntry(tempDir, 'sdk-thonnas');
    expect(await getRecordedLibDevLinkKeys(tempDir)).toEqual(new Set());
  });

  it('tolerates a missing schema_version and a non-object lib_dev_links map', async () => {
    await fs.ensureDir(path.join(tempDir, '.thonnas'));
    await fs.writeFile(
      path.join(tempDir, '.thonnas', 'lib-dev-links.json'),
      JSON.stringify({ lib_dev_links: null }),
    );
    const data = await loadLibDevLinks(tempDir);
    expect(data.schema_version).toBe('1.0');
    expect(data.lib_dev_links).toEqual({});
  });
});

