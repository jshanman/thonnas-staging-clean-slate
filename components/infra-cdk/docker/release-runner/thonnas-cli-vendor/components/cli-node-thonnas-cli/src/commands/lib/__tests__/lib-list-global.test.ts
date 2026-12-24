/**
 * LibListCommand global mode (FEAT-017 Phase 1): lists libs under THONNAS_GLOBAL_HOME.
 */
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { LibListCommand } from '../list';

async function writeLib(root: string, key: string, version = '1.0.0'): Promise<void> {
  const dir = path.join(root, '.thonnas', 'libs', key);
  await fs.ensureDir(dir);
  await fs.writeJson(path.join(dir, 'thonnas-package.json'), {
    name: `@thonnas/${key}`,
    version,
    thonnas: { package_type: 'lib', key, lib_type: 'sdk' },
  });
}

describe('LibListCommand global mode', () => {
  let globalRoot: string;
  let projectRoot: string;
  let savedGlobalHome: string | undefined;
  let logSpy: jest.SpyInstance;

  beforeEach(async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-lib-list-global-'));
    globalRoot = path.join(tmp, 'home');
    projectRoot = path.join(tmp, 'project');
    await fs.ensureDir(globalRoot);
    await fs.ensureDir(projectRoot);
    savedGlobalHome = process.env.THONNAS_GLOBAL_HOME;
    process.env.THONNAS_GLOBAL_HOME = globalRoot;
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    logSpy.mockRestore();
    if (savedGlobalHome === undefined) delete process.env.THONNAS_GLOBAL_HOME;
    else process.env.THONNAS_GLOBAL_HOME = savedGlobalHome;
    await fs.remove(path.dirname(globalRoot));
  });

  it('lists global libs sorted, ignoring options.projectRoot', async () => {
    await writeLib(globalRoot, 'zeta');
    await writeLib(globalRoot, 'alpha', '2.0.0');
    await writeLib(projectRoot, 'project-only');

    const libs = await new LibListCommand({ global: true, projectRoot, quiet: true } as any).getInstalledLibs();

    expect(libs.map((lib) => lib.key)).toEqual(['alpha', 'zeta']);
    expect(libs[0]).toMatchObject({ name: '@thonnas/alpha', version: '2.0.0' });
  });

  it('--json reports scope, home and libs', async () => {
    await writeLib(globalRoot, 'sdk');

    await new LibListCommand({ global: true, json: true } as any).execute();

    const payload = JSON.parse(logSpy.mock.calls[0][0]);
    expect(payload.scope).toBe('global');
    expect(payload.home).toBe(path.join(path.resolve(globalRoot), '.thonnas'));
    expect(payload.libs.map((lib: { key: string }) => lib.key)).toEqual(['sdk']);
  });

  it('project-scope --json stays a bare array', async () => {
    await writeLib(projectRoot, 'proj-lib');

    await new LibListCommand({ json: true, projectRoot } as any).execute();

    const payload = JSON.parse(logSpy.mock.calls[0][0]);
    expect(Array.isArray(payload)).toBe(true);
    expect(payload[0].key).toBe('proj-lib');
  });

  it('prints a pointer to install -g when empty', async () => {
    const out: string[] = [];
    logSpy.mockImplementation((...args: unknown[]) => {
      out.push(args.join(' '));
    });
    await new LibListCommand({ global: true } as any).execute();
    expect(out.join('\n')).toMatch(/No libs installed globally yet/);
    expect(out.join('\n')).toMatch(/thonnas install <package-name> -g/);
  });

  it('refuses under NODE_ENV=test without a global home override', async () => {
    delete process.env.THONNAS_GLOBAL_HOME;
    await expect(new LibListCommand({ global: true } as any).execute()).rejects.toThrow(
      /Refusing to touch the real home/,
    );
  });
});

