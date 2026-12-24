import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { resolveThonnasProjectName } from '../../config/utils/project-config';
import { resolveInstance } from '../local-instances/resolve';
import { InstanceLockError, InstanceRegistryError, PortRangeExhaustedError } from '../errors';
import { Logger } from '../logger';
import {
  buildThonnasScriptChildEnv,
  discardNewReservations,
  mergeThonnasScriptChildEnv,
  resetInstanceCache,
  takeNewReservations,
} from '../thonnas-script-env';
import { dropNewReservationsAfterFailure } from '../local-instances/release';

jest.mock('../logger');
jest.mock('../update-notifier', () => ({
  UpdateNotifier: { getCurrentVersion: jest.fn().mockResolvedValue('9.9.9') },
}));
jest.mock('../../config/utils/project-config', () => ({
  ...jest.requireActual('../../config/utils/project-config'),
  resolveThonnasProjectName: jest.fn(),
}));
jest.mock('../local-instances/release', () => ({
  dropNewReservationsAfterFailure: jest.fn().mockResolvedValue([]),
}));
jest.mock('../local-instances/manifest', () => ({
  discoverLocalInstanceComponents: jest.fn().mockResolvedValue([{ statusHook: '/c/hook.sh' }]),
}));
jest.mock('../local-instances/resolve', () => {
  const actual = jest.requireActual('../local-instances/resolve');
  return { resolveInstance: jest.fn((...args: unknown[]) => actual.resolveInstance(...args)) };
});

const mockedProjectName = resolveThonnasProjectName as unknown as jest.Mock;
const mockedResolve = resolveInstance as unknown as jest.Mock;

describe('thonnas-script-env instance modes', () => {
  const savedEnv = { ...process.env };
  let tmp: string;

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-script-env-'));
    mockedProjectName.mockReset();
    mockedProjectName.mockResolvedValue('thonnas-marketplace');
    mockedResolve.mockClear();
    resetInstanceCache();
    (Logger.warn as jest.Mock).mockClear();
    delete process.env.THONNAS_PROJECT_NAME;
    delete process.env.THONNAS_INSTANCE;
    process.env.THONNAS_HOME = path.join(tmp, 'home');
  });

  afterEach(async () => {
    process.env = { ...savedEnv };
    await fs.remove(tmp);
  });

  it('adds no instance variables and does not touch the registry by default', async () => {
    const env = await buildThonnasScriptChildEnv(tmp);
    expect(env).toEqual({
      THONNAS_PROJECT_ROOT: tmp,
      THONNAS_CLI_VERSION: '9.9.9',
      THONNAS_PROJECT_NAME: 'thonnas-marketplace',
    });
    expect(mockedResolve).not.toHaveBeenCalled();
    expect(await fs.pathExists(path.join(tmp, 'home'))).toBe(false);
  });

  it('treats an explicit "none" exactly like the default', async () => {
    const env = await buildThonnasScriptChildEnv(tmp, { instance: 'none' });
    expect(env).not.toHaveProperty('THONNAS_INSTANCE');
    expect(mockedResolve).not.toHaveBeenCalled();
  });

  it('allocate registers the checkout and adds both variables', async () => {
    const env = await buildThonnasScriptChildEnv(tmp, { instance: 'allocate' });
    expect(env.THONNAS_INSTANCE).toBe('thonnas-marketplace');
    expect(env.THONNAS_INSTANCE_PRIMARY).toBe('true');
    expect(mockedResolve).toHaveBeenCalledWith(
      tmp,
      expect.objectContaining({ mode: 'allocate', projectName: 'thonnas-marketplace' }),
    );
  });

  it('never changes THONNAS_PROJECT_NAME (deploy naming stays untouched)', async () => {
    const env = await buildThonnasScriptChildEnv(tmp, { instance: 'allocate' });
    expect(env.THONNAS_PROJECT_NAME).toBe('thonnas-marketplace');
    expect(env.THONNAS_INSTANCE).toBeDefined();
  });

  it('read adds no variables for a checkout that was never registered', async () => {
    const env = await buildThonnasScriptChildEnv(tmp, { instance: 'read' });
    expect(env).not.toHaveProperty('THONNAS_INSTANCE');
    expect(await fs.pathExists(path.join(tmp, 'home'))).toBe(false);
  });

  it('read adds the variables for a registered checkout', async () => {
    await buildThonnasScriptChildEnv(tmp, { instance: 'allocate' });
    const env = await buildThonnasScriptChildEnv(tmp, { instance: 'read' });
    expect(env.THONNAS_INSTANCE).toBe('thonnas-marketplace');
  });

  it('read swallows registry problems so stop still works', async () => {
    mockedResolve.mockRejectedValueOnce(new Error('registry unreadable'));
    const env = await buildThonnasScriptChildEnv(tmp, { instance: 'read' });
    expect(env).not.toHaveProperty('THONNAS_INSTANCE');
  });

  it('allocate continues without an instance (and warns once) when the registry is unusable', async () => {
    mockedResolve.mockRejectedValueOnce(new InstanceRegistryError('/home/.thonnas/instances.json', 'could not be written (EACCES)'));
    mockedResolve.mockRejectedValueOnce(new InstanceRegistryError('/home/.thonnas/instances.json', 'could not be written (EACCES)'));
    const first = await buildThonnasScriptChildEnv(tmp, { instance: 'allocate' });
    const other = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-script-env-b-'));
    const second = await buildThonnasScriptChildEnv(other, { instance: 'allocate' });
    await fs.remove(other);
    expect(first).not.toHaveProperty('THONNAS_INSTANCE');
    expect(second).not.toHaveProperty('THONNAS_INSTANCE');
    expect(Logger.warn).toHaveBeenCalledTimes(1);
    expect((Logger.warn as jest.Mock).mock.calls[0][0]).toMatch(/Continuing without a local instance name/);
  });

  it('allocate continues without an instance when the home directory is unusable (read-only or blocked)', async () => {
    const blocker = path.join(tmp, 'blocker');
    await fs.writeFile(blocker, 'a file where the thonnas home should be created');
    process.env.THONNAS_HOME = path.join(blocker, 'home');
    const env = await buildThonnasScriptChildEnv(tmp, { instance: 'allocate' });
    expect(env).not.toHaveProperty('THONNAS_INSTANCE');
    expect(env.THONNAS_PROJECT_NAME).toBe('thonnas-marketplace');
    expect(Logger.warn).toHaveBeenCalledTimes(1);
  });

  it('allocate still fails for a live registry lock and for real user errors', async () => {
    mockedResolve.mockRejectedValueOnce(new InstanceLockError('/home/.thonnas/instances.lock', { pid: 1 }));
    await expect(buildThonnasScriptChildEnv(tmp, { instance: 'allocate' })).rejects.toBeInstanceOf(InstanceLockError);
    mockedResolve.mockRejectedValueOnce(new Error('Invalid THONNAS_INSTANCE "Bad Name"'));
    await expect(buildThonnasScriptChildEnv(tmp, { instance: 'allocate' })).rejects.toThrow(/Invalid THONNAS_INSTANCE/);
  });

  it('registers once per checkout per process even when called for every component', async () => {
    await Promise.all(Array.from({ length: 5 }, () => buildThonnasScriptChildEnv(tmp, { instance: 'allocate' })));
    await buildThonnasScriptChildEnv(tmp, { instance: 'allocate' });
    expect(mockedResolve).toHaveBeenCalledTimes(1);
  });

  it('does not cache a failed allocation', async () => {
    mockedResolve.mockRejectedValueOnce(new Error('transient'));
    await expect(buildThonnasScriptChildEnv(tmp, { instance: 'allocate' })).rejects.toThrow('transient');
    const env = await buildThonnasScriptChildEnv(tmp, { instance: 'allocate' });
    expect(env.THONNAS_INSTANCE).toBe('thonnas-marketplace');
  });

  it("uses the caller's THONNAS_INSTANCE when set, and registers it", async () => {
    process.env.THONNAS_INSTANCE = 'caller-stack';
    const merged = await mergeThonnasScriptChildEnv(tmp, { instance: 'allocate' });
    expect(merged.THONNAS_INSTANCE).toBe('caller-stack');
  });

  it('merge keeps unrelated process env entries', async () => {
    process.env.SOME_OTHER_VAR = 'kept';
    const merged = await mergeThonnasScriptChildEnv(tmp);
    expect(merged.SOME_OTHER_VAR).toBe('kept');
    expect(merged).not.toHaveProperty('THONNAS_INSTANCE');
  });
});

describe('thonnas-script-env allocated host ports', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    mockedProjectName.mockReset();
    mockedProjectName.mockResolvedValue('thonnas-marketplace');
    mockedResolve.mockReset();
    resetInstanceCache();
    delete process.env.THONNAS_PROJECT_NAME;
    delete process.env.THONNAS_INSTANCE;
  });

  afterEach(() => {
    process.env = { ...savedEnv };
  });

  const resolved = (primary: boolean, ports: Record<string, number>) => ({
    instance: primary ? 'thonnas-marketplace' : 'thonnas-marketplace-abc123',
    primary,
    root: '/p',
    registered: true,
    ports,
    portDefaults: { WEB_PORT: 8080, DBG_PORT: 9229 },
  });

  it('adds only the ports that moved off their defaults for a later checkout', async () => {
    mockedResolve.mockResolvedValue(resolved(false, { WEB_PORT: 8180, DBG_PORT: 9229 }));
    const env = await buildThonnasScriptChildEnv('/p', { instance: 'allocate' });
    expect(env).toMatchObject({ THONNAS_INSTANCE_PRIMARY: 'false', WEB_PORT: '8180' });
    expect(env).not.toHaveProperty('DBG_PORT');
  });

  it('adds no port variables for the primary checkout', async () => {
    mockedResolve.mockResolvedValue(resolved(true, { WEB_PORT: 8080, DBG_PORT: 9229 }));
    const env = await buildThonnasScriptChildEnv('/p', { instance: 'allocate' });
    expect(env.THONNAS_INSTANCE_PRIMARY).toBe('true');
    expect(env).not.toHaveProperty('WEB_PORT');
    expect(env).not.toHaveProperty('DBG_PORT');
  });

  it('passes the ports through to the merged child env', async () => {
    mockedResolve.mockResolvedValue(resolved(false, { WEB_PORT: 8180, DBG_PORT: 9329 }));
    const merged = await mergeThonnasScriptChildEnv('/p', { instance: 'allocate' });
    expect(merged.WEB_PORT).toBe('8180');
    expect(merged.DBG_PORT).toBe('9329');
  });

  it('serves the same ports from the per-process cache', async () => {
    mockedResolve.mockResolvedValue(resolved(false, { WEB_PORT: 8180, DBG_PORT: 9229 }));
    const first = await buildThonnasScriptChildEnv('/p', { instance: 'allocate' });
    const second = await buildThonnasScriptChildEnv('/p', { instance: 'allocate' });
    expect(second.WEB_PORT).toBe(first.WEB_PORT);
    expect(mockedResolve).toHaveBeenCalledTimes(1);
  });

  it('adds no port variables in none mode', async () => {
    const env = await buildThonnasScriptChildEnv('/p', { instance: 'none' });
    expect(env).not.toHaveProperty('WEB_PORT');
    expect(mockedResolve).not.toHaveBeenCalled();
  });

  it('still fails for an exhausted port range', async () => {
    mockedResolve.mockRejectedValue(new PortRangeExhaustedError(['WEB_PORT'], '20000-20010', 'No free port was found.'));
    await expect(buildThonnasScriptChildEnv('/p', { instance: 'allocate' })).rejects.toMatchObject({ exitCode: 12 });
  });
});

describe('thonnas-script-env new reservations', () => {
  const savedEnv = { ...process.env };
  const mockedDrop = dropNewReservationsAfterFailure as unknown as jest.Mock;
  const resolvedWith = (newPorts: Record<string, number>) => ({
    instance: 'thonnas-marketplace-abc123',
    primary: false,
    root: '/p',
    registered: true,
    ports: { WEB_PORT: 8180, ...newPorts },
    portDefaults: { WEB_PORT: 8080 },
    newPorts,
  });

  beforeEach(() => {
    mockedProjectName.mockReset();
    mockedProjectName.mockResolvedValue('thonnas-marketplace');
    mockedResolve.mockReset();
    mockedDrop.mockClear();
    resetInstanceCache();
    delete process.env.THONNAS_PROJECT_NAME;
    delete process.env.THONNAS_INSTANCE;
  });

  afterEach(() => {
    process.env = { ...savedEnv };
  });

  it('remembers what an allocate call reserved and hands it over once', async () => {
    mockedResolve.mockResolvedValue(resolvedWith({ WEB_PORT: 8180 }));
    await buildThonnasScriptChildEnv('/p', { instance: 'allocate' });
    expect(takeNewReservations('/p')).toEqual({ instance: 'thonnas-marketplace-abc123', ports: { WEB_PORT: 8180 } });
    expect(takeNewReservations('/p')).toBeNull();
  });

  it('remembers nothing when no port is new, or in read mode', async () => {
    mockedResolve.mockResolvedValue(resolvedWith({}));
    await buildThonnasScriptChildEnv('/p', { instance: 'allocate' });
    expect(takeNewReservations('/p')).toBeNull();
    mockedResolve.mockResolvedValue(resolvedWith({ WEB_PORT: 8180 }));
    await buildThonnasScriptChildEnv('/q', { instance: 'read' });
    expect(takeNewReservations('/q')).toBeNull();
  });

  it('keeps the notes of two checkouts apart', async () => {
    mockedResolve.mockResolvedValue(resolvedWith({ WEB_PORT: 8180 }));
    await buildThonnasScriptChildEnv('/p', { instance: 'allocate' });
    await buildThonnasScriptChildEnv('/q', { instance: 'allocate' });
    expect(takeNewReservations('/p')?.ports).toEqual({ WEB_PORT: 8180 });
    expect(takeNewReservations('/q')?.ports).toEqual({ WEB_PORT: 8180 });
  });

  it('discardNewReservations drops them with the components status hooks and clears the note', async () => {
    mockedResolve.mockResolvedValue(resolvedWith({ WEB_PORT: 8180 }));
    await buildThonnasScriptChildEnv('/p', { instance: 'allocate' });
    await discardNewReservations('/p');
    expect(mockedDrop).toHaveBeenCalledWith('/p', {
      newPorts: { WEB_PORT: 8180 },
      instance: 'thonnas-marketplace-abc123',
      components: [{ statusHook: '/c/hook.sh' }],
    });
    expect(takeNewReservations('/p')).toBeNull();
  });

  it('discardNewReservations does nothing when nothing was reserved', async () => {
    await discardNewReservations('/p');
    expect(mockedDrop).not.toHaveBeenCalled();
  });

  it('discardNewReservations never throws, so it cannot hide the error of a failed start', async () => {
    mockedResolve.mockResolvedValue(resolvedWith({ WEB_PORT: 8180 }));
    await buildThonnasScriptChildEnv('/p', { instance: 'allocate' });
    mockedDrop.mockRejectedValueOnce(new Error('registry locked'));
    await expect(discardNewReservations('/p')).resolves.toBeUndefined();
  });
});

// @intent FEAT-018 phase 4: scripts spawned by the CLI learn which CLI started them (THONNAS_BIN[_ARGS])
describe('currentCliInvocationEnv', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { currentCliInvocationEnv } = require('../thonnas-script-env');
  it('uses node plus the script when running under node', () => {
    expect(currentCliInvocationEnv('C:\\Program Files\\nodejs\\node.exe', 'C:\\x y\\thonnas.js')).toEqual({
      THONNAS_BIN: 'C:\\Program Files\\nodejs\\node.exe',
      THONNAS_BIN_ARGS: JSON.stringify(['C:\\x y\\thonnas.js']),
    });
  });
  it('uses the executable alone for a single-file build', () => {
    expect(currentCliInvocationEnv('/opt/thonnas/thonnas', '/opt/thonnas/thonnas')).toEqual({ THONNAS_BIN: '/opt/thonnas/thonnas', THONNAS_BIN_ARGS: '[]' });
  });
});

