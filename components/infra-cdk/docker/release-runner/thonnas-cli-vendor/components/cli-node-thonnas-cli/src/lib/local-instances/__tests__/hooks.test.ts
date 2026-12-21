import { execFile } from 'child_process';
import * as fs from 'fs-extra';
import { Logger } from '../../logger';
import { runStatusHook, runStatusHookPorts } from '../hooks';

jest.mock('child_process');
jest.mock('fs-extra');
jest.mock('../../logger');

const mockedExecFile = execFile as unknown as jest.Mock;
const mockedPathExists = fs.pathExists as unknown as jest.Mock;

type ExecCb = (err: (Error & { code?: number | string }) | null, stdout: string, stderr: string) => void;

function respondWith(error: (Error & { code?: number | string }) | null, stderr = ''): void {
  mockedExecFile.mockImplementation((_cmd: string, _args: string[], _opts: unknown, cb: ExecCb) => {
    cb(error, '', stderr);
    return {} as never;
  });
}

function exit(code: number | string): Error & { code?: number | string } {
  return Object.assign(new Error(`exit ${code}`), { code });
}

describe('runStatusHook', () => {
  beforeEach(() => {
    mockedExecFile.mockReset();
    mockedPathExists.mockReset();
    mockedPathExists.mockResolvedValue(true);
  });

  it('treats a missing script as free without spawning anything', async () => {
    mockedPathExists.mockResolvedValue(false);
    await expect(runStatusHook('/c/hook.sh', { instance: 'p', root: '/work/a' })).resolves.toBe('free');
    expect(mockedExecFile).not.toHaveBeenCalled();
  });

  it('maps exit 0 to free', async () => {
    respondWith(null);
    await expect(runStatusHook('/c/hook.sh', { instance: 'p', root: '/work/a' })).resolves.toBe('free');
  });

  it('maps exit 1 to mine', async () => {
    respondWith(exit(1));
    await expect(runStatusHook('/c/hook.sh', { instance: 'p', root: '/work/a' })).resolves.toBe('mine');
  });

  it('maps exit 2 to occupied', async () => {
    respondWith(exit(2));
    await expect(runStatusHook('/c/hook.sh', { instance: 'p', root: '/work/a' })).resolves.toBe('occupied');
  });

  it('treats other failures, timeouts and spawn errors as free so a broken hook never blocks a start', async () => {
    respondWith(exit(127), 'bash: docker: command not found');
    await expect(runStatusHook('/c/hook.sh', { instance: 'p', root: '/work/a' })).resolves.toBe('free');
    respondWith(exit('ETIMEDOUT'));
    await expect(runStatusHook('/c/hook.sh', { instance: 'p', root: '/work/a' })).resolves.toBe('free');
    // Said once, so users learn why legacy-stack detection is off without a warning on every start
    expect(Logger.warn).toHaveBeenCalledTimes(1);
    expect((Logger.warn as jest.Mock).mock.calls[0][0]).toMatch(/instance status hook/);
  });

  it('passes arguments as an array so paths with spaces stay intact', async () => {
    respondWith(null);
    await runStatusHook('/my comp/hook.sh', { instance: 'p', root: '/work/my project', timeoutMs: 123 });
    expect(mockedExecFile).toHaveBeenCalledTimes(1);
    const [cmd, args, opts] = mockedExecFile.mock.calls[0];
    expect(cmd).toBe('bash');
    expect(args).toEqual(['/my comp/hook.sh', '--instance', 'p', '--root', '/work/my project']);
    expect(opts).toMatchObject({ timeout: 123 });
  });
});

describe('runStatusHookPorts', () => {
  const args = { instance: 'p', root: '/work/a' };
  const respondWithOutput = (error: (Error & { code?: number | string }) | null, stdout: string): void => {
    mockedExecFile.mockImplementation((_cmd: string, _args: string[], _opts: unknown, cb: ExecCb) => {
      cb(error, stdout, '');
      return {} as never;
    });
  };

  beforeEach(() => {
    mockedExecFile.mockReset();
    mockedPathExists.mockReset();
    mockedPathExists.mockResolvedValue(true);
  });

  it('passes --ports and parses one port per line, ignoring other lines', async () => {
    respondWithOutput(exit(1), '8080\nnoise\n  3000  \n8080\n99999\n0\n');
    await expect(runStatusHookPorts('/c/hook.sh', args)).resolves.toEqual([3000, 8080]);
    expect(mockedExecFile.mock.calls[0][1]).toEqual(['/c/hook.sh', '--instance', 'p', '--root', '/work/a', '--ports']);
  });

  it('returns an empty list for a hook that prints nothing', async () => {
    respondWithOutput(null, '');
    await expect(runStatusHookPorts('/c/hook.sh', args)).resolves.toEqual([]);
  });

  it('accepts exit 2 (another root holds the name) and still parses the output', async () => {
    respondWithOutput(exit(2), '');
    await expect(runStatusHookPorts('/c/hook.sh', args)).resolves.toEqual([]);
  });

  it('returns null for a missing script', async () => {
    mockedPathExists.mockResolvedValue(false);
    await expect(runStatusHookPorts('/c/hook.sh', args)).resolves.toBeNull();
    expect(mockedExecFile).not.toHaveBeenCalled();
  });

  it('returns null when the hook fails or times out (a hook without --ports support)', async () => {
    respondWithOutput(exit(64), 'usage: instance-status.sh');
    await expect(runStatusHookPorts('/c/hook.sh', args)).resolves.toBeNull();
    respondWithOutput(exit('ETIMEDOUT'), '');
    await expect(runStatusHookPorts('/c/hook.sh', args)).resolves.toBeNull();
  });

  it('keeps a path with spaces as one argument', async () => {
    respondWithOutput(null, '');
    await runStatusHookPorts('/c/my hooks/hook.sh', { instance: 'p', root: 'C:/My Work/a' });
    expect(mockedExecFile.mock.calls[0][1][0]).toBe('/c/my hooks/hook.sh');
    expect(mockedExecFile.mock.calls[0][1][4]).toBe('C:/My Work/a');
  });
});

