/**
 * LockManager writes a project-scoped lock, not a cwd-scoped one.
 */
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { LockManager } from '../lock-manager';
import { restoreProcessCwd } from './helpers/restore-cwd';

describe('LockManager project-root lock', () => {
  let tmpDir: string;
  let previousCwd: string;

  beforeEach(async () => {
    previousCwd = process.cwd();
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-lock-root-'));
    await fs.ensureDir(path.join(tmpDir, '.thonnas'));
    await fs.ensureDir(path.join(tmpDir, 'components', 'api-nest'));
    LockManager.clearLockFilePathOverride();
    (LockManager as any).currentLock = null;
  });

  afterEach(async () => {
    restoreProcessCwd(previousCwd);
    await LockManager.releaseLock().catch(() => {});
    LockManager.clearLockFilePathOverride();
    (LockManager as any).currentLock = null;
    await fs.remove(tmpDir).catch(() => {});
  });

  it('writes .thonnas/.lock at the project root when cwd is a component dir', async () => {
    process.chdir(path.join(tmpDir, 'components', 'api-nest'));
    await LockManager.acquireLock('test-install');
    expect(await fs.pathExists(path.join(tmpDir, '.thonnas', '.lock'))).toBe(true);
    expect(
      await fs.pathExists(path.join(tmpDir, 'components', 'api-nest', '.thonnas', '.lock')),
    ).toBe(false);
    await LockManager.releaseLock();
  });
});

