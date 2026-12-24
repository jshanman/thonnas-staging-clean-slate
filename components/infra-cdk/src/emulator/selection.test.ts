import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  EmulatorConfigError,
  RELAUNCH_MARKER_VAR,
  applySelectionToTarget,
  isEmulatorTargetRequested,
  loadProjectConfig,
  readSelection,
  type ProcessEnv,
} from './emulator-config';
import { prepareEmulatorTarget } from './prepare';

const emulatorVars = {
  INFRA_AWS_EMULATOR_HOST_ENDPOINT: 'https://127.0.0.1:9297',
  INFRA_AWS_EMULATOR_CA_BUNDLE: 'C:/emu/ca.pem',
  INFRA_AWS_EMULATOR_CREDENTIALS_FILE: 'C:/emu/emulator_credentials',
  INFRA_AWS_EMULATOR_CONFIG_FILE: 'C:/emu/config',
};
const identity = { Account: '000000000000', Arn: 'arn:aws:iam::000000000000:user/emulator' };
const selectEmulator = { development: { INFRA_CDK_AWS_EMULATOR: 'infra-aws-emulator' } };

describe('readSelection', () => {
  it('returns undefined when nothing is set', () => {
    expect(readSelection('development', {})).toBeUndefined();
    expect(readSelection('development', { INFRA_CDK_AWS_EMULATOR: '  ' }, { default: { INFRA_CDK_AWS_EMULATOR: '' } })).toBeUndefined();
  });

  it('prefers a non-empty environment variable over project/config.json', () => {
    expect(readSelection('development', { INFRA_CDK_AWS_EMULATOR: 'infra-localstack' }, selectEmulator)).toEqual({
      value: 'infra-localstack',
      source: 'environment',
    });
  });

  it('reads the env section of project/config.json, then the default section', () => {
    expect(readSelection('development', {}, selectEmulator)).toEqual({ value: 'infra-aws-emulator', source: 'project/config.json' });
    expect(readSelection('development', {}, { default: { INFRA_CDK_AWS_EMULATOR: 'infra-localstack' } })?.value).toBe('infra-localstack');
    expect(
      readSelection('development', {}, { default: { INFRA_CDK_AWS_EMULATOR: 'infra-localstack' }, development: { INFRA_CDK_AWS_EMULATOR: 'infra-aws-emulator' } })?.value,
    ).toBe('infra-aws-emulator');
  });
});

describe('applySelectionToTarget', () => {
  it('turns emulator mode on for env development when the selection is infra-aws-emulator', () => {
    const env: ProcessEnv = {};
    expect(applySelectionToTarget('development', env, selectEmulator)).toBe(true);
    expect(env.INFRA_CDK_TARGET).toBe('aws-emulator');
    expect(isEmulatorTargetRequested('development', env)).toBe(true);
  });

  it('also works when the selection comes from the environment variable', () => {
    const env: ProcessEnv = { INFRA_CDK_AWS_EMULATOR: 'infra-aws-emulator' };
    expect(applySelectionToTarget('development', env)).toBe(true);
    expect(env.INFRA_CDK_TARGET).toBe('aws-emulator');
  });

  it('leaves everything alone for infra-localstack or no selection', () => {
    for (const config of [undefined, { default: { INFRA_CDK_AWS_EMULATOR: 'infra-localstack' } }, {}]) {
      const env: ProcessEnv = {};
      expect(applySelectionToTarget('development', env, config)).toBe(false);
      expect(env.INFRA_CDK_TARGET).toBeUndefined();
    }
  });

  it('ignores the setting in every other env, even an unrecognised value', () => {
    for (const name of ['beta', 'staging', 'production', 'local']) {
      const env: ProcessEnv = { INFRA_CDK_AWS_EMULATOR: 'infra-aws-emulator' };
      expect(applySelectionToTarget(name, env)).toBe(false);
      expect(env.INFRA_CDK_TARGET).toBeUndefined();
      expect(applySelectionToTarget(name, { INFRA_CDK_AWS_EMULATOR: 'something-else' })).toBe(false);
    }
  });

  it('lets an explicit INFRA_CDK_TARGET win and does not overwrite it', () => {
    const env: ProcessEnv = { INFRA_CDK_TARGET: 'aws-emulator' };
    expect(applySelectionToTarget('development', env, { default: { INFRA_CDK_AWS_EMULATOR: 'infra-localstack' } })).toBe(false);
    expect(env.INFRA_CDK_TARGET).toBe('aws-emulator');
    const other: ProcessEnv = { INFRA_CDK_TARGET: 'something' };
    expect(applySelectionToTarget('development', other, selectEmulator)).toBe(false);
    expect(other.INFRA_CDK_TARGET).toBe('something');
  });

  it('fails for an unrecognised value in development and names the value, its source and the supported values', () => {
    expect(() => applySelectionToTarget('development', { INFRA_CDK_AWS_EMULATOR: 'moto' })).toThrow(EmulatorConfigError);
    expect(() => applySelectionToTarget('development', {}, { default: { INFRA_CDK_AWS_EMULATOR: 'moto' } })).toThrow(
      /"moto" \(from project\/config\.json\).*infra-localstack, infra-aws-emulator/,
    );
  });
});

describe('loadProjectConfig', () => {
  const io = (files: Record<string, string>) => ({
    exists: (p: string) => Object.keys(files).some((f) => p.replace(/\\/g, '/').endsWith(f)),
    read: (p: string) => files[Object.keys(files).find((f) => p.replace(/\\/g, '/').endsWith(f)) as string],
  });

  it('reads project/config.json under the project root', () => {
    expect(loadProjectConfig('/proj', io({ 'project/config.json': '{"default":{"A":"b"}}' }))).toEqual({ default: { A: 'b' } });
  });

  it('returns undefined for no root, a missing file or invalid JSON', () => {
    expect(loadProjectConfig(undefined)).toBeUndefined();
    expect(loadProjectConfig('/proj', io({}))).toBeUndefined();
    expect(loadProjectConfig('/proj', io({ 'project/config.json': '{not json' }))).toBeUndefined();
  });
});

describe('prepareEmulatorTarget with a project selection', () => {
  let saved: NodeJS.ProcessEnv;
  beforeEach(() => {
    saved = { ...process.env };
    for (const key of ['INFRA_CDK_TARGET', 'INFRA_CDK_AWS_EMULATOR', RELAUNCH_MARKER_VAR, 'NODE_EXTRA_CA_CERTS', 'AWS_PROFILE', 'AWS_ACCESS_KEY_ID']) {
      delete process.env[key];
    }
    Object.assign(process.env, emulatorVars);
  });
  afterEach(() => {
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, saved);
    jest.restoreAllMocks();
  });

  it('runs the guard and relaunches with INFRA_CDK_TARGET set when only the environment variable selects the emulator', async () => {
    process.env.INFRA_CDK_AWS_EMULATOR = 'infra-aws-emulator';
    const exit = jest.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    let childEnv: NodeJS.ProcessEnv | undefined;
    await prepareEmulatorTarget('development', undefined, {
      relaunch: (env) => {
        childEnv = env;
        return 0;
      },
      guard: jest.fn(async () => identity) as never,
      log: () => undefined,
    });
    expect(childEnv?.INFRA_CDK_TARGET).toBe('aws-emulator');
    expect(childEnv?.[RELAUNCH_MARKER_VAR]).toBe('1');
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('does nothing for infra-localstack, even with the emulator variables present', async () => {
    process.env.INFRA_CDK_AWS_EMULATOR = 'infra-localstack';
    const guard = jest.fn();
    expect(await prepareEmulatorTarget('development', undefined, { guard: guard as never, log: () => undefined })).toBeUndefined();
    expect(guard).not.toHaveBeenCalled();
    expect(process.env.INFRA_CDK_TARGET).toBeUndefined();
  });

  it('does nothing in another env even if the project selects the emulator', async () => {
    process.env.INFRA_CDK_AWS_EMULATOR = 'infra-aws-emulator';
    const guard = jest.fn();
    expect(await prepareEmulatorTarget('beta', undefined, { guard: guard as never, log: () => undefined })).toBeUndefined();
    expect(guard).not.toHaveBeenCalled();
  });

  it('after the relaunch, the guard runs against the emulator identity', async () => {
    process.env.INFRA_CDK_AWS_EMULATOR = 'infra-aws-emulator';
    process.env[RELAUNCH_MARKER_VAR] = '1';
    process.env.NODE_EXTRA_CA_CERTS = 'C:/emu/ca.pem';
    const guard = jest.fn(async () => identity);
    const result = await prepareEmulatorTarget('development', undefined, { guard: guard as never, log: () => undefined });
    expect(guard).toHaveBeenCalledTimes(1);
    expect(result?.identity).toEqual(identity);
    expect(process.env.INFRA_CDK_TARGET).toBe('aws-emulator');
  });
});

