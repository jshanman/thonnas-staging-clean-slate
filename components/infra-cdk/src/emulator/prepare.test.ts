import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { RELAUNCH_MARKER_VAR } from './emulator-config';
import { prepareEmulatorTarget } from './prepare';

const emulatorVars = {
  INFRA_AWS_EMULATOR_HOST_ENDPOINT: 'https://127.0.0.1:9297',
  INFRA_AWS_EMULATOR_CA_BUNDLE: 'C:/emu/ca.pem',
  INFRA_AWS_EMULATOR_CREDENTIALS_FILE: 'C:/emu/emulator_credentials',
  INFRA_AWS_EMULATOR_CONFIG_FILE: 'C:/emu/config',
};
const identity = { Account: '000000000000', Arn: 'arn:aws:iam::000000000000:user/emulator' };

let saved: NodeJS.ProcessEnv;

beforeEach(() => {
  saved = { ...process.env };
});

afterEach(() => {
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, saved);
  jest.restoreAllMocks();
});

const setEnv = (values: Record<string, string>) => {
  // INFRA_CDK_AWS_EMULATOR too: a developer with the AWS Emulator selected in the environment must get the same results.
  for (const key of ['INFRA_CDK_TARGET', 'INFRA_CDK_AWS_EMULATOR', RELAUNCH_MARKER_VAR, 'NODE_EXTRA_CA_CERTS', 'AWS_PROFILE', 'AWS_ACCESS_KEY_ID']) delete process.env[key];
  Object.assign(process.env, values);
};

describe('prepareEmulatorTarget', () => {
  it('returns undefined and touches nothing when emulator mode was not requested', async () => {
    setEnv({ AWS_PROFILE: 'real-profile' });
    const guard = jest.fn();
    expect(await prepareEmulatorTarget('development', undefined, { guard: guard as never, log: () => undefined })).toBeUndefined();
    expect(guard).not.toHaveBeenCalled();
    expect(process.env.AWS_PROFILE).toBe('real-profile');
  });

  it('relaunches once with the emulator environment, and exits with the child status', async () => {
    setEnv({ INFRA_CDK_TARGET: 'aws-emulator', AWS_PROFILE: 'real-profile', AWS_ACCESS_KEY_ID: 'AKIAREAL', ...emulatorVars });
    const exit = jest.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    let childEnv: NodeJS.ProcessEnv | undefined;
    const guard = jest.fn();
    await prepareEmulatorTarget('development', undefined, {
      relaunch: (env) => {
        childEnv = env;
        return 7;
      },
      guard: guard as never,
      log: () => undefined,
    }).catch(() => undefined);
    expect(exit).toHaveBeenCalledWith(7);
    expect(childEnv?.NODE_EXTRA_CA_CERTS).toBe('C:/emu/ca.pem');
    expect(childEnv?.[RELAUNCH_MARKER_VAR]).toBe('1');
    expect(childEnv?.AWS_PROFILE).toBeUndefined();
    expect(childEnv?.AWS_ACCESS_KEY_ID).toBeUndefined();
    expect(childEnv?.AWS_ENDPOINT_URL).toBe('https://127.0.0.1:9297');
  });

  it('in the relaunched child it applies the environment, runs the guard and logs without secret values', async () => {
    setEnv({
      INFRA_CDK_TARGET: 'aws-emulator',
      [RELAUNCH_MARKER_VAR]: '1',
      NODE_EXTRA_CA_CERTS: 'C:/emu/ca.pem',
      AWS_PROFILE: 'real-profile',
      AWS_SECRET_ACCESS_KEY: 'super-secret-value',
      ...emulatorVars,
    });
    const logs: string[] = [];
    const guard = jest.fn(async () => identity);
    const prepared = await prepareEmulatorTarget('development', 'us-west-2', { guard: guard as never, log: (m) => logs.push(m) });
    expect(prepared?.identity).toEqual(identity);
    expect(prepared?.settings.region).toBe('us-west-2');
    expect(guard).toHaveBeenCalledTimes(1);
    expect(process.env.AWS_PROFILE).toBeUndefined();
    expect(process.env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
    expect(process.env.AWS_ENDPOINT_URL).toBe('https://127.0.0.1:9297');
    const joined = logs.join('\n');
    expect(joined).toContain('AWS_PROFILE');
    expect(joined).toContain('Verified identity 000000000000');
    expect(joined).not.toContain('super-secret-value');
  });

  it('propagates a guard failure so no deploy starts', async () => {
    setEnv({ INFRA_CDK_TARGET: 'aws-emulator', [RELAUNCH_MARKER_VAR]: '1', NODE_EXTRA_CA_CERTS: 'C:/emu/ca.pem', ...emulatorVars });
    const guard = jest.fn(async () => {
      throw new Error('not reachable');
    });
    await expect(prepareEmulatorTarget('development', undefined, { guard: guard as never, log: () => undefined })).rejects.toThrow('not reachable');
  });

  it('rejects emulator mode for any other env', async () => {
    setEnv({ INFRA_CDK_TARGET: 'aws-emulator', ...emulatorVars });
    await expect(prepareEmulatorTarget('beta', undefined, { log: () => undefined })).rejects.toThrow(/only allowed for env "development"/);
  });
});

