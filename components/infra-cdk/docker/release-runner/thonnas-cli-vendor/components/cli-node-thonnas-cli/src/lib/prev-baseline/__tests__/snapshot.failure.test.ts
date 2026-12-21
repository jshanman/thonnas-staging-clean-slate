/**
 * createSnapshot failure paths, with a fake git child process (no real git needed).
 */

import { EventEmitter } from 'events';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { PassThrough, Readable } from 'stream';

jest.mock('../git-exec', () => {
  const actual = jest.requireActual<typeof import('../git-exec')>('../git-exec');
  return { ...actual, spawnGit: jest.fn(), runGit: jest.fn(async () => '') };
});

import { spawnGit } from '../git-exec';
import { createSnapshot } from '../snapshot';

const mockedSpawn = spawnGit as jest.MockedFunction<typeof spawnGit>;

interface FakeChild extends EventEmitter {
  stdout: Readable;
  stderr: PassThrough;
  kill: jest.Mock;
}

/** @intent A stand-in for the git child: stdout bytes, optional stderr, controllable exit */
function fakeChild(opts: { stdout: Buffer | string; stderr?: string; exitOnEnd?: number; exitOnKill?: boolean }): FakeChild {
  const child = new EventEmitter() as FakeChild;
  child.stdout = Readable.from([Buffer.from(opts.stdout)]);
  child.stderr = new PassThrough();
  child.kill = jest.fn(() => {
    if (opts.exitOnKill) setImmediate(() => child.emit('close', null));
    return true;
  });
  if (opts.stderr) child.stderr.write(opts.stderr);
  if (opts.exitOnEnd !== undefined) {
    setTimeout(() => child.emit('close', opts.exitOnEnd), 20);
  }
  return child;
}

describe('createSnapshot failure paths', () => {
  let dest: string;

  beforeEach(() => {
    dest = fs.mkdtempSync(path.join(os.tmpdir(), 'snap-fail-'));
    mockedSpawn.mockReset();
  });

  afterEach(() => fs.removeSync(dest));

  const opts = () => ({ commit: 'a'.repeat(40), subpath: '', destDir: path.join(dest, 'tree'), cwd: dest });

  it('prefers git\'s own error when git exited non-zero and the tar stream was just a symptom', async () => {
    mockedSpawn.mockReturnValue(fakeChild({ stdout: '', stderr: 'fatal: not a valid object name\n', exitOnEnd: 128 }) as never);
    await expect(createSnapshot(opts())).rejects.toThrow(/git archive .* failed \(exit 128\): fatal: not a valid object name \[git wrote 0 bytes\]/);
  });

  it('stops a still-running git and rethrows the extraction error', async () => {
    const child = fakeChild({ stdout: 'this is definitely not a tar archive', exitOnKill: true });
    mockedSpawn.mockReturnValue(child as never);
    await expect(createSnapshot(opts())).rejects.toThrow(/TAR_BAD_ARCHIVE|archive/i);
    expect(child.kill).toHaveBeenCalledTimes(1);
  });

  it('explains an unreadable stream from a git that exited 0: bytes written and exit code', async () => {
    mockedSpawn.mockReturnValue(fakeChild({ stdout: 'not a tar archive at all', exitOnEnd: 0 }) as never);
    const err = await createSnapshot(opts()).then(() => null, (e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err!.message).toMatch(/wrote 24 bytes, exit 0\)/);
    expect(err!.message).toContain('TAR_BAD_ARCHIVE');
  });

  it('reports zero bytes for an empty stream from a git that exited 0', async () => {
    mockedSpawn.mockReturnValue(fakeChild({ stdout: '', exitOnEnd: 0 }) as never);
    const err = await createSnapshot(opts()).then(() => null, (e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err!.message).toMatch(/wrote 0 bytes, exit 0/);
  });

  it('includes git stderr in the diagnostics', async () => {
    mockedSpawn.mockReturnValue(fakeChild({ stdout: 'garbage garbage', stderr: 'warning: odd\n', exitOnEnd: 0 }) as never);
    const err = await createSnapshot(opts()).then(() => null, (e: Error) => e);
    expect(err!.message).toContain('stderr: warning: odd');
  });

  it('states that git was still running when it had to be stopped', async () => {
    const child = fakeChild({ stdout: 'this is definitely not a tar archive', exitOnKill: true });
    mockedSpawn.mockReturnValue(child as never);
    const err = await createSnapshot(opts()).then(() => null, (e: Error) => e);
    expect(err!.message).toContain('still running');
    expect(child.kill).toHaveBeenCalledTimes(1);
  });

  it('rejects when git cannot be started', async () => {
    const child = fakeChild({ stdout: '' });
    // Emit only once createSnapshot has actually spawned and attached its listeners.
    mockedSpawn.mockImplementation(() => {
      setImmediate(() => child.emit('error', new Error('spawn git ENOENT')));
      return child as never;
    });
    await expect(createSnapshot(opts())).rejects.toThrow();
  });

  it('reports a non-zero exit even when extraction itself succeeded', async () => {
    // A valid empty tar (two zero blocks) followed by a failing exit.
    const emptyTar = Buffer.alloc(1024);
    mockedSpawn.mockReturnValue(fakeChild({ stdout: emptyTar, stderr: 'fatal: boom\n', exitOnEnd: 1 }) as never);
    await expect(createSnapshot(opts())).rejects.toThrow(/exit 1.*boom/);
  });
});

