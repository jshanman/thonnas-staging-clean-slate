/**
 * The conformance runner's own time limit: a provider command that runs too long is killed together with the process the shell started
 * for it, not only the shell.
 *
 * @usecase Project@1.0.0
 * @action run_conformance
 */

import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { spawnExec } from '../beacon-checks';

jest.setTimeout(120000);

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const waitFor = async (condition: () => boolean | Promise<boolean>, ms: number): Promise<boolean> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await condition()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
};

describe('spawnExec time limit', () => {
  let dir: string;
  let providerPid: number | undefined;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'conf-exec-'));
    providerPid = undefined;
    // a provider that never finishes: it records its own pid (not the shell's) and waits
    await fs.writeFile(path.join(dir, 'hang.js'), "require('fs').writeFileSync('pid.txt', String(process.pid)); setInterval(() => {}, 1000);\n");
    await fs.writeFile(path.join(dir, 'ok.js'), "console.log('done');\n");
  });
  afterEach(async () => {
    // never leave the hanging provider behind, even when the test failed
    if (providerPid !== undefined && isAlive(providerPid)) {
      try {
        process.kill(providerPid, 'SIGKILL');
      } catch {
        // already gone
      }
    }
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  });

  it('rejects with the limit it was given and kills the provider process, not only the shell that started it', async () => {
    const pidFile = path.join(dir, 'pid.txt');
    const started = Date.now();
    const outcome = spawnExec('node hang.js', { cwd: dir, env: process.env, timeoutMs: 15000 }).catch((error: Error) => error);
    expect(await waitFor(() => fs.pathExists(pidFile), 14000)).toBe(true);
    providerPid = Number(await fs.readFile(pidFile, 'utf8'));
    const error = await outcome;
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('the provider command did not finish within 15000 ms');
    expect(Date.now() - started).toBeLessThan(60000);
    expect(await waitFor(() => !isAlive(providerPid as number), 20000)).toBe(true);
  });

  it('returns the output of a command that finishes in time', async () => {
    const result = await spawnExec('node ok.js', { cwd: dir, env: process.env, timeoutMs: 60000 });
    expect(result.code).toBe(0);
    expect(result.stdout.trim()).toBe('done');
  });
});

