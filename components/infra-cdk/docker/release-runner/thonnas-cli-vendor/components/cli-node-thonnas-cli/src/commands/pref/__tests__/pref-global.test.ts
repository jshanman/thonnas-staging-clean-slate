/**
 * `thonnas pref get|set -g` user-level preferences (FEAT-017 Phase 4, AC-6.4).
 */
import { Command } from 'commander';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { registerPrefCommand } from '../pref-command';

describe('thonnas pref -g', () => {
  let tmp: string;
  let saved: string | undefined;
  let logSpy: jest.SpyInstance;
  let exitSpy: jest.SpyInstance;
  const file = () => path.join(tmp, '.thonnas', 'preferences', 'thonnas-cli.json');

  const run = async (...args: string[]) => {
    const program = new Command();
    program.exitOverride();
    registerPrefCommand(program);
    await program.parseAsync(['node', 'thonnas', 'pref', ...args]);
  };

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-pref-global-'));
    saved = process.env.THONNAS_GLOBAL_HOME;
    process.env.THONNAS_GLOBAL_HOME = tmp;
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    exitSpy = jest.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as never);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    if (saved === undefined) delete process.env.THONNAS_GLOBAL_HOME;
    else process.env.THONNAS_GLOBAL_HOME = saved;
    await fs.remove(tmp);
  });

  it('sets and gets ai.global.enabled in the user-level file, coercing booleans', async () => {
    await run('set', 'ai.global.enabled', 'false', '-g');

    expect(await fs.readJson(file())).toEqual({ ai: { global: { enabled: false } } });
    await run('get', 'ai.global.enabled', '-g');
    expect(logSpy).toHaveBeenCalledWith('false');
  });

  it('stores a comma-separated target string as given', async () => {
    await run('set', 'ai.global.targets', 'claudecode,cursor', '--global');
    expect((await fs.readJson(file())).ai.global.targets).toBe('claudecode,cursor');
  });

  it('keeps other keys already in the user-level file', async () => {
    await fs.outputJson(file(), { keep: 'me' });
    await run('set', 'ai.global.enabled', 'true', '-g');
    expect(await fs.readJson(file())).toEqual({ keep: 'me', ai: { global: { enabled: true } } });
  });

  it('rejects -g combined with another --pref-file', async () => {
    await expect(run('set', 'a.b', '1', '-g', '--pref-file', 'tm-session-lifecycle')).rejects.toThrow('exit 1');
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(await fs.pathExists(file())).toBe(false);
  });

  it('refuses under NODE_ENV=test without THONNAS_GLOBAL_HOME', async () => {
    delete process.env.THONNAS_GLOBAL_HOME;
    await expect(run('set', 'ai.global.enabled', 'false', '-g')).rejects.toThrow('exit 1');
  });

  it('get reports an unset preference without failing', async () => {
    await run('get', 'ai.global.enabled', '-g');
    expect(exitSpy).not.toHaveBeenCalled();
  });
});

