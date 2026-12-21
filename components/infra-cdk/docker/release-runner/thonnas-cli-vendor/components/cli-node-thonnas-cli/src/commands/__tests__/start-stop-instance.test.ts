/**
 * start/stop pass the right local-instance mode to the script env builder, and start/stop manage
 * the reservation (a failed start drops what it just reserved; `stop --release` frees the checkout) (FEAT-016)
 */

import { exec } from 'child_process';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { StartCommand } from '../start';
import { StopCommand } from '../stop';
import { Logger } from '../../lib/logger';
import { releaseInstance } from '../../lib/local-instances/release';
import { resolveInstance } from '../../lib/local-instances/resolve';
import { discardNewReservations, mergeThonnasScriptChildEnv } from '../../lib/thonnas-script-env';

jest.mock('../../lib/logger');
jest.mock('../../lib/thonnas-script-env', () => ({
  mergeThonnasScriptChildEnv: jest.fn().mockResolvedValue({ PATH: process.env.PATH }),
  discardNewReservations: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../lib/local-instances/release', () => ({
  releaseInstance: jest.fn().mockResolvedValue(null),
}));
jest.mock('../../lib/local-instances/resolve', () => ({
  resolveInstance: jest.fn().mockResolvedValue(null),
}));
jest.mock('child_process', () => ({
  exec: jest.fn(),
}));

const mockedMerge = mergeThonnasScriptChildEnv as unknown as jest.Mock;
const mockedDiscard = discardNewReservations as unknown as jest.Mock;
const mockedRelease = releaseInstance as unknown as jest.Mock;
const mockedExec = exec as unknown as jest.Mock;

type ExecCb = (err: Error | null, stdout: string, stderr: string) => void;

function scriptsSucceed(): void {
  mockedExec.mockImplementation((_cmd: string, _opts: unknown, cb: ExecCb) => {
    setImmediate(() => cb(null, '', ''));
  });
}

function scriptsFail(): void {
  mockedExec.mockImplementation((_cmd: string, _opts: unknown, cb: ExecCb) => {
    setImmediate(() => cb(Object.assign(new Error('boom'), { stdout: '', stderr: '' }), '', ''));
  });
}

describe('start/stop local instance modes', () => {
  let root: string;
  let originalCwd: string;
  let originalExitCode: typeof process.exitCode;

  async function addComponent(name: string, withScripts = true): Promise<void> {
    const comp = path.join(root, 'components', name);
    await fs.outputJson(path.join(comp, 'thonnas-package.json'), {
      name: `@thonnas/${name}`,
      version: '1.0.0',
      thonnas: { package_type: 'component', key: name, component_type: 'infra' },
    });
    if (withScripts) {
      await fs.outputFile(path.join(comp, 'scripts', 'start.development.sh'), '#!/usr/bin/env bash\n');
      await fs.outputFile(path.join(comp, 'scripts', 'stop.development.sh'), '#!/usr/bin/env bash\n');
    }
  }

  beforeEach(async () => {
    originalCwd = process.cwd();
    originalExitCode = process.exitCode;
    process.exitCode = undefined;
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-start-stop-'));
    await fs.writeJson(path.join(root, 'thonnas-package.json'), {
      name: 'demo',
      version: '1.0.0',
      thonnas: { package_type: 'project' },
    });
    await addComponent('infra-docker');
    process.chdir(root);
    mockedMerge.mockClear();
    mockedDiscard.mockClear();
    mockedRelease.mockReset().mockResolvedValue(null);
    mockedExec.mockReset();
    (resolveInstance as unknown as jest.Mock).mockReset().mockResolvedValue(null);
    scriptsSucceed();
    (Logger.warn as jest.Mock).mockClear();
    (Logger.info as jest.Mock).mockClear();
  });

  afterEach(async () => {
    process.chdir(originalCwd);
    process.exitCode = originalExitCode;
    await fs.remove(root);
  });

  it('start registers the checkout (allocate)', async () => {
    await new StartCommand({ quiet: true }).execute();
    expect(mockedMerge).toHaveBeenCalledTimes(1);
    expect(mockedMerge).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ configEnv: 'development', instance: 'allocate' }),
    );
  });

  it('stop only reads an existing registration (read)', async () => {
    await new StopCommand({ quiet: true }).execute();
    expect(mockedMerge).toHaveBeenCalledTimes(1);
    expect(mockedMerge).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ configEnv: 'development', instance: 'read' }),
    );
  });

  describe('moved ports', () => {
    it('lists the host ports that differ from their defaults after a start', async () => {
      (resolveInstance as unknown as jest.Mock).mockResolvedValue({
        ports: { WEB_ANGULAR_HOST_PORT: 20003, API_NEST_APP_PORT: 3000 },
        portDefaults: { WEB_ANGULAR_HOST_PORT: 4200, API_NEST_APP_PORT: 3000 },
      });
      await new StartCommand({}).execute();
      const lines = (Logger.info as jest.Mock).mock.calls.map((c) => String(c[0]));
      expect(lines).toContain('  WEB_ANGULAR_HOST_PORT: 4200 -> 20003');
      expect(lines.join('\n')).not.toContain('API_NEST_APP_PORT');
    });

    it('prints nothing extra when every port kept its default', async () => {
      (resolveInstance as unknown as jest.Mock).mockResolvedValue({
        ports: { API_NEST_APP_PORT: 3000 },
        portDefaults: { API_NEST_APP_PORT: 3000 },
      });
      await new StartCommand({}).execute();
      const lines = (Logger.info as jest.Mock).mock.calls.map((c) => String(c[0]));
      expect(lines.join('\n')).not.toContain('differ from their defaults');
    });
  });

  describe('a failed start', () => {
    it('takes back the reservations this run made', async () => {
      scriptsFail();
      await new StartCommand({ quiet: true }).execute();
      expect(process.exitCode).toBe(1);
      expect(mockedDiscard).toHaveBeenCalledTimes(1);
      expect(mockedDiscard).toHaveBeenCalledWith(expect.stringContaining('thonnas-start-stop-'));
    });

    it('keeps them when every script succeeds', async () => {
      await new StartCommand({ quiet: true }).execute();
      expect(mockedDiscard).not.toHaveBeenCalled();
    });
  });

  describe('stop --release', () => {
    it('plain stop never touches the reservation', async () => {
      await new StopCommand({ quiet: true }).execute();
      expect(mockedRelease).not.toHaveBeenCalled();
    });

    it('frees the checkout after every stop script succeeded', async () => {
      mockedRelease.mockResolvedValue({ instance: 'demo', ports: { WEB_PORT: 8180 } });
      await new StopCommand({ quiet: true, release: true }).execute();
      expect(mockedRelease).toHaveBeenCalledTimes(1);
      expect(process.exitCode).toBeUndefined();
      const messages = (Logger.info as jest.Mock).mock.calls.map((c) => String(c[0])).join('\n');
      expect(messages).toContain('Released local instance "demo"');
      expect(messages).toContain('WEB_PORT=8180');
    });

    it('releases nothing when a stop script fails', async () => {
      scriptsFail();
      await new StopCommand({ quiet: true, release: true }).execute();
      expect(process.exitCode).toBe(1);
      expect(mockedRelease).not.toHaveBeenCalled();
    });

    it('says there is nothing to release for a checkout that was never registered, and exits 0', async () => {
      mockedRelease.mockResolvedValue(null);
      await new StopCommand({ quiet: true, release: true }).execute();
      expect(process.exitCode).toBeUndefined();
      const messages = (Logger.info as jest.Mock).mock.calls.map((c) => String(c[0])).join('\n');
      expect(messages).toContain('Nothing to release');
    });

    it('passes --reset to the scripts and still releases when both flags are given', async () => {
      mockedRelease.mockResolvedValue({ instance: 'demo', ports: {} });
      await new StopCommand({ quiet: true, release: true, reset: true }).execute();
      expect(mockedExec.mock.calls[0][0]).toContain('--reset');
      expect(mockedRelease).toHaveBeenCalledTimes(1);
    });

    it('still releases when no component has a stop script (nothing was running to stop)', async () => {
      await fs.remove(path.join(root, 'components', 'infra-docker', 'scripts'));
      await new StopCommand({ quiet: true, release: true }).execute();
      expect(mockedExec).not.toHaveBeenCalled();
      expect(mockedRelease).toHaveBeenCalledTimes(1);
    });

    it('reports a registry problem as a warning and keeps the exit code of the stop itself', async () => {
      mockedRelease.mockRejectedValue(new Error('registry is locked'));
      await new StopCommand({ quiet: true, release: true }).execute();
      expect(process.exitCode).toBeUndefined();
      expect((Logger.warn as jest.Mock).mock.calls.map((c) => String(c[0])).join('\n')).toContain('registry is locked');
    });
  });
});

