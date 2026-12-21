import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { InstanceLockError, InstanceRegistryError } from '../errors';
import { withMachineLock } from '../lock-manager';

describe('withMachineLock', () => {
  let dir: string;
  let lockPath: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-machine-lock-'));
    lockPath = path.join(dir, 'x.lock');
  });

  afterEach(async () => {
    await fs.remove(dir);
  });

  it('runs the function and removes the lock afterwards', async () => {
    const result = await withMachineLock(lockPath, async () => {
      expect(await fs.pathExists(lockPath)).toBe(true);
      return 42;
    });
    expect(result).toBe(42);
    expect(await fs.pathExists(lockPath)).toBe(false);
  });

  it('releases the lock when the function throws', async () => {
    await expect(
      withMachineLock(lockPath, async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await fs.pathExists(lockPath)).toBe(false);
  });

  it('serializes concurrent critical sections', async () => {
    let active = 0;
    let maxActive = 0;
    const run = () =>
      withMachineLock(lockPath, async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 10));
        active -= 1;
      });
    await Promise.all(Array.from({ length: 8 }, run));
    expect(maxActive).toBe(1);
  });

  it('breaks a lock whose owner process is dead', async () => {
    await fs.writeJson(lockPath, { pid: 2147483646, started_at: new Date().toISOString() });
    const result = await withMachineLock(lockPath, async () => 'ran', { waitMs: 2000, pollMs: 10 });
    expect(result).toBe('ran');
  });

  it('lets several waiters break one abandoned lock without ever overlapping', async () => {
    await fs.writeJson(lockPath, { pid: 2147483646, started_at: new Date().toISOString() });
    let active = 0;
    let maxActive = 0;
    const run = () =>
      withMachineLock(
        lockPath,
        async () => {
          active += 1;
          maxActive = Math.max(maxActive, active);
          await new Promise((r) => setTimeout(r, 15));
          active -= 1;
        },
        { waitMs: 5000, pollMs: 5 },
      );
    await Promise.all(Array.from({ length: 10 }, run));
    expect(maxActive).toBe(1);
  });

  it('breaks an unreadable lock file that is older than the stale limit', async () => {
    await fs.writeFile(lockPath, 'garbage');
    const old = new Date(Date.now() - 60_000);
    await fs.utimes(lockPath, old, old);
    const result = await withMachineLock(lockPath, async () => 'ran', { waitMs: 2000, pollMs: 10, staleMs: 1000 });
    expect(result).toBe('ran');
  });

  it('times out with InstanceLockError (exit 10) when a live process holds the lock', async () => {
    await fs.writeJson(lockPath, { pid: process.pid, started_at: new Date().toISOString() });
    const attempt = withMachineLock(lockPath, async () => 'never', { waitMs: 80, pollMs: 10 });
    await expect(attempt).rejects.toBeInstanceOf(InstanceLockError);
    await expect(attempt).rejects.toMatchObject({ exitCode: 10 });
    // The holder's lock must not be removed by the loser
    expect(await fs.pathExists(lockPath)).toBe(true);
  });

  it('reports an unusable lock directory as a registry error (exit 11), not a crash', async () => {
    const file = path.join(dir, 'a-file');
    await fs.writeFile(file, 'x');
    const attempt = withMachineLock(path.join(file, 'sub', 'x.lock'), async () => 'never');
    await expect(attempt).rejects.toBeInstanceOf(InstanceRegistryError);
    await expect(attempt).rejects.toMatchObject({ exitCode: 11 });
    await expect(attempt).rejects.toThrow(/could not be locked/);
  });

  it('does not delete a lock it no longer owns on release', async () => {
    await withMachineLock(lockPath, async () => {
      await fs.writeJson(lockPath, { pid: process.pid + 1, started_at: new Date().toISOString() });
    });
    expect(await fs.pathExists(lockPath)).toBe(true);
  });
});

