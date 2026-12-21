/**
 * `lib remove -g` runs the global AI sync afterwards when a manifest exists (FEAT-017 Phase 3, AC-2.3).
 */
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';

jest.mock('../../../lib/lock-manager');
jest.mock('../../../lib/git-validator');
jest.mock('../../../lib/ai-sync/global-sync', () => ({
  readGlobalSyncManifest: jest.fn(),
  runGlobalSync: jest.fn(),
}));

import { LibRemoveCommand } from '../remove';
import { LockManager } from '../../../lib/lock-manager';
import { InstallationTracker } from '../../../lib/installation-tracker';
import { readGlobalSyncManifest, runGlobalSync } from '../../../lib/ai-sync/global-sync';

const mockedLock = LockManager as jest.Mocked<typeof LockManager>;
const mockedRead = readGlobalSyncManifest as jest.Mock;
const mockedSync = runGlobalSync as jest.Mock;

const MANIFEST = { version: 1, status: 'complete', targets: ['claudecode'], features: ['rules', 'commands'], libs: [], outputs: [] };

async function writeLib(root: string, key: string): Promise<void> {
  const dir = path.join(root, '.thonnas', 'libs', key);
  await fs.outputJson(path.join(dir, 'thonnas-package.json'), {
    name: `@thonnas/${key}`, version: '1.0.0', thonnas: { package_type: 'lib', key, lib_type: 'sdk' },
  });
  await new InstallationTracker(root).recordInstallation({ name: `@thonnas/${key}`, version: '1.0.0', installedAt: new Date().toISOString() });
}

describe('LibRemoveCommand global sync after removal', () => {
  let tmp: string;
  let globalRoot: string;
  let savedGlobalHome: string | undefined;
  let logSpy: jest.SpyInstance;
  let savedExitCode: number | undefined;

  beforeEach(async () => {
    jest.clearAllMocks();
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-remove-sync-'));
    globalRoot = path.join(tmp, 'home');
    await fs.ensureDir(globalRoot);
    savedGlobalHome = process.env.THONNAS_GLOBAL_HOME;
    process.env.THONNAS_GLOBAL_HOME = globalRoot;
    savedExitCode = process.exitCode as number | undefined;
    process.exitCode = undefined;
    mockedLock.acquireLock.mockResolvedValue(undefined);
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    await writeLib(globalRoot, 'sdk');
  });

  afterEach(async () => {
    logSpy.mockRestore();
    process.exitCode = savedExitCode;
    if (savedGlobalHome === undefined) delete process.env.THONNAS_GLOBAL_HOME;
    else process.env.THONNAS_GLOBAL_HOME = savedGlobalHome;
    await fs.remove(tmp);
  });

  it('runs the sync with the manifest targets and features, holding the lock, and reports cleaned outputs', async () => {
    mockedRead.mockResolvedValue({ manifest: MANIFEST });
    mockedSync.mockResolvedValue({ status: 'complete', cleaned: ['.claude/commands/a.md'], keptEdited: [], warnings: [] });

    await new LibRemoveCommand({ global: true, json: true } as any, ['sdk']).execute();

    expect(mockedSync).toHaveBeenCalledWith(expect.objectContaining({ holdsLock: true, cleanupOnly: true, targets: ['claudecode'], features: ['rules', 'commands'] }));
    const payload = JSON.parse(logSpy.mock.calls[0][0]);
    expect(payload.sync).toEqual({ ran: true, status: 'complete', cleaned: ['.claude/commands/a.md'], keptEdited: [], warnings: [] });
    expect(process.exitCode).toBeUndefined();
    expect(await fs.pathExists(path.join(globalRoot, '.thonnas', 'libs', 'sdk'))).toBe(false);
  });

  it('skips the sync when no manifest exists (nothing was ever applied)', async () => {
    mockedRead.mockResolvedValue({ manifest: null });

    await new LibRemoveCommand({ global: true, json: true } as any, ['sdk']).execute();

    expect(mockedSync).not.toHaveBeenCalled();
    expect(JSON.parse(logSpy.mock.calls[0][0]).sync).toEqual({ ran: false, skippedReason: 'no global outputs were synced yet' });
  });

  it('skips the sync with --no-sync', async () => {
    mockedRead.mockResolvedValue({ manifest: MANIFEST });

    await new LibRemoveCommand({ global: true, json: true, sync: false } as any, ['sdk']).execute();

    expect(mockedSync).not.toHaveBeenCalled();
    expect(mockedRead).not.toHaveBeenCalled();
    expect(JSON.parse(logSpy.mock.calls[0][0]).sync).toEqual({ ran: false, skippedReason: '--no-sync' });
  });

  it('dry-run never syncs', async () => {
    mockedRead.mockResolvedValue({ manifest: MANIFEST });

    await new LibRemoveCommand({ global: true, json: true, dryRun: true } as any, ['sdk']).execute();

    expect(mockedSync).not.toHaveBeenCalled();
    expect(JSON.parse(logSpy.mock.calls[0][0]).sync.skippedReason).toBe('dry-run');
    expect(await fs.pathExists(path.join(globalRoot, '.thonnas', 'libs', 'sdk'))).toBe(true);
  });

  it('a failing sync is reported and sets a non-zero exit code, but the lib stays removed', async () => {
    mockedRead.mockResolvedValue({ manifest: MANIFEST });
    mockedSync.mockRejectedValue(new Error('disk full'));

    await new LibRemoveCommand({ global: true, json: true } as any, ['sdk']).execute();

    expect(JSON.parse(logSpy.mock.calls[0][0]).sync).toEqual({ ran: true, error: 'disk full' });
    expect(process.exitCode).toBe(1);
    expect(await fs.pathExists(path.join(globalRoot, '.thonnas', 'libs', 'sdk'))).toBe(false);
  });

  it('an untrusted manifest skips the sync with the reason', async () => {
    mockedRead.mockResolvedValue({ manifest: null, untrusted: 'unreadable' });

    await new LibRemoveCommand({ global: true, json: true } as any, ['sdk']).execute();

    expect(mockedSync).not.toHaveBeenCalled();
    expect(JSON.parse(logSpy.mock.calls[0][0]).sync.skippedReason).toMatch(/untrusted \(unreadable\)/);
  });

  it('project scope never syncs and reports no sync field', async () => {
    const project = path.join(tmp, 'project');
    await writeLib(project, 'sdk');
    await fs.outputJson(path.join(project, 'thonnas-package.json'), { name: 'p', version: '1.0.0', dependencies: { '@thonnas/sdk': '^1.0.0' } });

    await new LibRemoveCommand({ json: true, projectRoot: project } as any, ['sdk']).execute();

    expect(mockedSync).not.toHaveBeenCalled();
    expect(JSON.parse(logSpy.mock.calls[0][0]).sync).toBeUndefined();
  });
});

