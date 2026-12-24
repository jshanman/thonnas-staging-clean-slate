/**
 * LibRemoveCommand (FEAT-017 Phase 1): global and project scope, flags, exit behavior.
 */
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';

jest.mock('../../../lib/lock-manager');
jest.mock('../../../lib/git-validator');

import { LibRemoveCommand } from '../remove';
import { LockManager } from '../../../lib/lock-manager';
import { GitValidator } from '../../../lib/git-validator';
import { InstallationTracker } from '../../../lib/installation-tracker';

const mockedLock = LockManager as jest.Mocked<typeof LockManager>;
const mockedGit = GitValidator as jest.Mocked<typeof GitValidator>;

async function writeLib(root: string, key: string, dependencies: Record<string, string> = {}): Promise<void> {
  const dir = path.join(root, '.thonnas', 'libs', key);
  await fs.ensureDir(dir);
  await fs.writeJson(path.join(dir, 'thonnas-package.json'), {
    name: `@thonnas/${key}`,
    version: '1.0.0',
    dependencies,
    thonnas: { package_type: 'lib', key, lib_type: 'sdk' },
  });
  await new InstallationTracker(root).recordInstallation({
    name: `@thonnas/${key}`,
    version: '1.0.0',
    installedAt: new Date().toISOString(),
  });
}

describe('LibRemoveCommand', () => {
  let tmp: string;
  let globalRoot: string;
  let projectRoot: string;
  let savedGlobalHome: string | undefined;
  let logSpy: jest.SpyInstance;

  beforeEach(async () => {
    jest.clearAllMocks();
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-lib-remove-'));
    globalRoot = path.join(tmp, 'home');
    projectRoot = path.join(tmp, 'project');
    await fs.ensureDir(globalRoot);
    await fs.ensureDir(projectRoot);
    savedGlobalHome = process.env.THONNAS_GLOBAL_HOME;
    process.env.THONNAS_GLOBAL_HOME = globalRoot;
    mockedLock.acquireLock.mockResolvedValue(undefined);
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    logSpy.mockRestore();
    if (savedGlobalHome === undefined) delete process.env.THONNAS_GLOBAL_HOME;
    else process.env.THONNAS_GLOBAL_HOME = savedGlobalHome;
    await fs.remove(tmp);
  });

  it('removes a global lib with a global lock and no git checks', async () => {
    await writeLib(globalRoot, 'sdk');

    await new LibRemoveCommand({ global: true, quiet: true, projectRoot } as any, ['sdk']).execute();

    expect(await fs.pathExists(path.join(globalRoot, '.thonnas', 'libs', 'sdk'))).toBe(false);
    expect(mockedLock.acquireLock).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      expect.objectContaining({ root: path.resolve(globalRoot), waitMs: 30000 }),
    );
    expect(mockedGit.ensureGitRepository).not.toHaveBeenCalled();
    expect(mockedGit.ensureCleanWorkingDirectory).not.toHaveBeenCalled();
  });

  it('never touches the project when removing globally', async () => {
    await writeLib(globalRoot, 'sdk');
    await writeLib(projectRoot, 'sdk');

    await new LibRemoveCommand({ global: true, quiet: true, projectRoot } as any, ['sdk']).execute();

    expect(await fs.pathExists(path.join(projectRoot, '.thonnas', 'libs', 'sdk'))).toBe(true);
  });

  it('removes a project lib and updates thonnas-package.json (project scope)', async () => {
    await writeLib(projectRoot, 'sdk');
    await fs.writeJson(path.join(projectRoot, 'thonnas-package.json'), {
      name: 'proj',
      version: '1.0.0',
      dependencies: { '@thonnas/sdk': '^1.0.0' },
    });

    await new LibRemoveCommand({ quiet: true, projectRoot } as any, ['sdk']).execute();

    expect(await fs.pathExists(path.join(projectRoot, '.thonnas', 'libs', 'sdk'))).toBe(false);
    expect((await fs.readJson(path.join(projectRoot, 'thonnas-package.json'))).dependencies).toEqual({});
    expect(mockedGit.ensureCleanWorkingDirectory).toHaveBeenCalled();
  });

  it('--dry-run removes nothing and --json reports what would go', async () => {
    await writeLib(globalRoot, 'sdk');

    await new LibRemoveCommand({ global: true, dryRun: true, json: true } as any, ['sdk']).execute();

    expect(await fs.pathExists(path.join(globalRoot, '.thonnas', 'libs', 'sdk'))).toBe(true);
    const payload = JSON.parse(logSpy.mock.calls[0][0]);
    expect(payload).toMatchObject({ ok: true, dryRun: true, scope: 'global' });
    expect(payload.removed.map((e: { key: string }) => e.key)).toEqual(['sdk']);
  });

  it('--json success lists removed libs', async () => {
    await writeLib(globalRoot, 'sdk', { '@thonnas/dep': '^1.0.0' });
    await writeLib(globalRoot, 'dep');
    await new InstallationTracker(globalRoot).recordInstallation({
      name: '@thonnas/dep',
      version: '1.0.0',
      installedAt: new Date().toISOString(),
      direct: false,
    });

    await new LibRemoveCommand({ global: true, json: true } as any, ['sdk']).execute();

    const payload = JSON.parse(logSpy.mock.calls[0][0]);
    expect(payload.removed.map((e: { key: string }) => e.key).sort()).toEqual(['dep', 'sdk']);
  });

  it('rejects with the key and searched path when the lib is not installed (non-zero exit via ThonnasError)', async () => {
    await expect(new LibRemoveCommand({ global: true, quiet: true } as any, ['ghost']).execute()).rejects.toThrow(
      /ghost.*not installed globally/,
    );
  });

  it('requires a key', async () => {
    await expect(new LibRemoveCommand({ global: true } as any, []).execute()).rejects.toThrow(/Name the lib to remove/);
  });

  it('refuses under NODE_ENV=test without a global home override', async () => {
    delete process.env.THONNAS_GLOBAL_HOME;
    await expect(new LibRemoveCommand({ global: true } as any, ['sdk']).execute()).rejects.toThrow(
      /Refusing to touch the real home/,
    );
  });
});

