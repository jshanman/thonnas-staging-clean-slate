/**
 * Explicit-root (global scope) lock: separate from the cwd project lock, atomic, bounded wait.
 * Uses the real filesystem (the sibling lock-manager.test.ts mocks fs-extra).
 */
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { LockManager } from '../lock-manager';
import { LockExistsError } from '../errors';

describe('LockManager explicit-root lock', () => {
  let tmpDir: string;
  let globalRoot: string;
  let projectLock: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-lock-explicit-'));
    globalRoot = path.join(tmpDir, 'home');
    projectLock = path.join(tmpDir, 'project', '.thonnas', '.lock');
    await fs.ensureDir(path.dirname(projectLock));
    LockManager.setLockFilePath(projectLock);
    (LockManager as any).currentLock = null;
    (LockManager as any).activeLockPath = null;
  });

  afterEach(async () => {
    await LockManager.releaseLock();
    LockManager.clearLockFilePathOverride();
    await fs.remove(tmpDir).catch(() => {});
  });

  it('writes the lock under the explicit root, not the project lock path', async () => {
    await LockManager.acquireLock('install -g', 'tx1', { root: globalRoot });
    expect(await fs.pathExists(path.join(globalRoot, '.thonnas', '.lock'))).toBe(true);
    expect(await fs.pathExists(projectLock)).toBe(false);
  });

  it('releasing a global lock leaves a held project lock in place', async () => {
    await fs.writeJson(projectLock, { pid: process.pid, command: 'other', started_at: new Date().toISOString() });
    await LockManager.acquireLock('install -g', 'tx1', { root: globalRoot });
    await LockManager.releaseLock();
    expect(await fs.pathExists(path.join(globalRoot, '.thonnas', '.lock'))).toBe(false);
    expect(await fs.pathExists(projectLock)).toBe(true);
  });

  it('releasing a project lock leaves a held global lock in place', async () => {
    const globalLock = path.join(globalRoot, '.thonnas', '.lock');
    await fs.ensureDir(path.dirname(globalLock));
    await fs.writeJson(globalLock, { pid: process.pid, command: 'other', started_at: new Date().toISOString() });
    await LockManager.acquireLock('component install', 'tx2');
    await LockManager.releaseLock();
    expect(await fs.pathExists(projectLock)).toBe(false);
    expect(await fs.pathExists(globalLock)).toBe(true);
  });

  it('fails immediately with the holder PID when waitMs is 0', async () => {
    const globalLock = path.join(globalRoot, '.thonnas', '.lock');
    await fs.ensureDir(path.dirname(globalLock));
    await fs.writeJson(globalLock, { pid: process.pid, command: 'holder-cmd', started_at: new Date().toISOString() });
    await expect(LockManager.acquireLock('install -g', 'tx3', { root: globalRoot })).rejects.toThrow(LockExistsError);
    await expect(LockManager.acquireLock('install -g', 'tx3', { root: globalRoot })).rejects.toThrow(
      new RegExp(`PID: ${process.pid}`),
    );
    expect(LockManager.hasLock()).toBe(false);
  });

  it('waits for the holder to release within waitMs', async () => {
    const globalLock = path.join(globalRoot, '.thonnas', '.lock');
    await fs.ensureDir(path.dirname(globalLock));
    await fs.writeJson(globalLock, { pid: process.pid, command: 'holder', started_at: new Date().toISOString() });
    setTimeout(() => {
      fs.removeSync(globalLock);
    }, 250);
    await LockManager.acquireLock('install -g', 'tx4', { root: globalRoot, waitMs: 3000 });
    expect(LockManager.hasLock()).toBe(true);
  });

  it('times out after waitMs with a LockExistsError', async () => {
    const globalLock = path.join(globalRoot, '.thonnas', '.lock');
    await fs.ensureDir(path.dirname(globalLock));
    await fs.writeJson(globalLock, { pid: process.pid, command: 'holder', started_at: new Date().toISOString() });
    const started = Date.now();
    await expect(LockManager.acquireLock('install -g', 'tx5', { root: globalRoot, waitMs: 300 })).rejects.toThrow(
      LockExistsError,
    );
    expect(Date.now() - started).toBeGreaterThanOrEqual(250);
  });

  it('reclaims a stale lock whose PID is dead', async () => {
    const globalLock = path.join(globalRoot, '.thonnas', '.lock');
    await fs.ensureDir(path.dirname(globalLock));
    await fs.writeJson(globalLock, { pid: 2147483646, command: 'dead', started_at: new Date().toISOString() });
    await LockManager.acquireLock('install -g', 'tx6', { root: globalRoot });
    const written = await fs.readJson(globalLock);
    expect(written.pid).toBe(process.pid);
    expect(written.command).toBe('install -g');
  });

  it('two racing acquires: exactly one wins', async () => {
    const results = await Promise.allSettled([
      LockManager.acquireLock('a', 'tx7a', { root: globalRoot }),
      LockManager.acquireLock('b', 'tx7b', { root: globalRoot }),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    expect(fulfilled).toHaveLength(1);
  });
});

