import { describe, expect, it } from '@jest/globals';
import {
  CREDENTIAL_VARIABLES,
  EmulatorConfigError,
  RELAUNCH_MARKER_VAR,
  applyEmulatorEnv,
  assertNativePath,
  buildEmulatorEnv,
  isEmulatorTargetRequested,
  loadEmulatorEnvFile,
  needsRelaunch,
  parseEnvFile,
  readEmulatorSettings,
  type ProcessEnv,
} from './emulator-config';

const baseEnv = (): ProcessEnv => ({
  INFRA_AWS_EMULATOR_HOST_ENDPOINT: 'https://127.0.0.1:9297',
  INFRA_AWS_EMULATOR_CA_BUNDLE: 'C:/emu/ca.pem',
  INFRA_AWS_EMULATOR_CREDENTIALS_FILE: 'C:/emu/emulator_credentials',
  INFRA_AWS_EMULATOR_CONFIG_FILE: 'C:/emu/config',
});

describe('isEmulatorTargetRequested', () => {
  it('is false when INFRA_CDK_TARGET is unset or empty', () => {
    expect(isEmulatorTargetRequested('development', {})).toBe(false);
    expect(isEmulatorTargetRequested('development', { INFRA_CDK_TARGET: '' })).toBe(false);
    expect(isEmulatorTargetRequested('beta', {})).toBe(false);
  });

  it('is true only for aws-emulator with env development', () => {
    expect(isEmulatorTargetRequested('development', { INFRA_CDK_TARGET: 'aws-emulator' })).toBe(true);
    expect(isEmulatorTargetRequested('Development', { INFRA_CDK_TARGET: 'aws-emulator' })).toBe(true);
  });

  it('rejects any other env, including local and beta', () => {
    for (const env of ['local', 'beta', 'staging', 'production']) {
      expect(() => isEmulatorTargetRequested(env, { INFRA_CDK_TARGET: 'aws-emulator' })).toThrow(/only allowed for env "development"/);
    }
  });

  it('rejects unknown target values', () => {
    expect(() => isEmulatorTargetRequested('development', { INFRA_CDK_TARGET: 'localstack' })).toThrow(EmulatorConfigError);
  });
});

describe('parseEnvFile and loadEmulatorEnvFile', () => {
  it('parses KEY=VALUE lines, quotes and comments', () => {
    const parsed = parseEnvFile('# comment\nA=1\n\nB="two words"\nC=\'x\'\r\nD=a=b\n');
    expect(parsed).toEqual({ A: '1', B: 'two words', C: 'x', D: 'a=b' });
  });

  it('returns the environment unchanged when no file variable is set', () => {
    expect(loadEmulatorEnvFile({ A: '1' })).toEqual({ A: '1' });
  });

  it('fills missing values from the file but never overrides explicit variables', () => {
    const merged = loadEmulatorEnvFile(
      { INFRA_AWS_EMULATOR_ENDPOINT_ENV_FILE: 'C:/emu/endpoint.env', INFRA_AWS_EMULATOR_CA_BUNDLE: 'C:/explicit/ca.pem' },
      {
        exists: () => true,
        read: () => 'INFRA_AWS_EMULATOR_CA_BUNDLE=C:/file/ca.pem\nINFRA_AWS_EMULATOR_HOST_ENDPOINT=https://127.0.0.1:1234\n',
      },
    );
    expect(merged.INFRA_AWS_EMULATOR_CA_BUNDLE).toBe('C:/explicit/ca.pem');
    expect(merged.INFRA_AWS_EMULATOR_HOST_ENDPOINT).toBe('https://127.0.0.1:1234');
  });

  it('fails clearly when the named file does not exist', () => {
    expect(() =>
      loadEmulatorEnvFile({ INFRA_AWS_EMULATOR_ENDPOINT_ENV_FILE: 'C:/nope.env' }, { exists: () => false, read: () => '' }),
    ).toThrow(/does not exist/);
  });
});

describe('readEmulatorSettings', () => {
  it('reads the required variables and defaults the region to us-east-1', () => {
    const settings = readEmulatorSettings(baseEnv(), { platform: 'win32' });
    expect(settings).toEqual({
      endpoint: 'https://127.0.0.1:9297',
      caBundle: 'C:/emu/ca.pem',
      credentialsFile: 'C:/emu/emulator_credentials',
      configFile: 'C:/emu/config',
      region: 'us-east-1',
    });
  });

  it('names every missing variable', () => {
    expect(() => readEmulatorSettings({ INFRA_AWS_EMULATOR_HOST_ENDPOINT: 'https://127.0.0.1:9297' })).toThrow(
      /INFRA_AWS_EMULATOR_CA_BUNDLE, INFRA_AWS_EMULATOR_CREDENTIALS_FILE, INFRA_AWS_EMULATOR_CONFIG_FILE/,
    );
  });

  it('applies region precedence: option, AWS_REGION, INFRA_AWS_EMULATOR_REGION, default', () => {
    const env = { ...baseEnv(), AWS_REGION: 'eu-west-1', INFRA_AWS_EMULATOR_REGION: 'ap-south-1' };
    expect(readEmulatorSettings(env, { region: 'us-west-2', platform: 'linux' }).region).toBe('us-west-2');
    expect(readEmulatorSettings(env, { platform: 'linux' }).region).toBe('eu-west-1');
    expect(readEmulatorSettings({ ...baseEnv(), INFRA_AWS_EMULATOR_REGION: 'ap-south-1' }, { platform: 'linux' }).region).toBe('ap-south-1');
    expect(readEmulatorSettings(baseEnv(), { platform: 'linux' }).region).toBe('us-east-1');
  });

  it('requires an https loopback endpoint', () => {
    expect(() => readEmulatorSettings({ ...baseEnv(), INFRA_AWS_EMULATOR_HOST_ENDPOINT: 'http://127.0.0.1:9297' })).toThrow(/https/);
    expect(() => readEmulatorSettings({ ...baseEnv(), INFRA_AWS_EMULATOR_HOST_ENDPOINT: 'https://example.com:9297' })).toThrow(/this machine/);
    expect(() => readEmulatorSettings({ ...baseEnv(), INFRA_AWS_EMULATOR_HOST_ENDPOINT: 'not a url' })).toThrow(/not a valid URL/);
    expect(readEmulatorSettings({ ...baseEnv(), INFRA_AWS_EMULATOR_HOST_ENDPOINT: 'https://localhost:50000/' }, { platform: 'linux' }).endpoint).toBe(
      'https://localhost:50000',
    );
  });

  it('rejects POSIX-style paths on Windows only', () => {
    const posix = { ...baseEnv(), INFRA_AWS_EMULATOR_CA_BUNDLE: '/c/emu/ca.pem' };
    expect(() => readEmulatorSettings(posix, { platform: 'win32' })).toThrow(/POSIX-style path/);
    expect(readEmulatorSettings(posix, { platform: 'linux' }).caBundle).toBe('/c/emu/ca.pem');
    expect(() => assertNativePath('x', '/d/data', 'win32')).toThrow(EmulatorConfigError);
    expect(() => assertNativePath('x', 'D:/data', 'win32')).not.toThrow();
  });
});

describe('buildEmulatorEnv and applyEmulatorEnv', () => {
  const settings = readEmulatorSettings(baseEnv(), { platform: 'win32' });

  it('sets the endpoint, both CA variables, credential files, region and CDK switches', () => {
    const { set } = buildEmulatorEnv(settings);
    expect(set).toMatchObject({
      AWS_ENDPOINT_URL: 'https://127.0.0.1:9297',
      AWS_CA_BUNDLE: 'C:/emu/ca.pem',
      NODE_EXTRA_CA_CERTS: 'C:/emu/ca.pem',
      AWS_SHARED_CREDENTIALS_FILE: 'C:/emu/emulator_credentials',
      AWS_CONFIG_FILE: 'C:/emu/config',
      AWS_REGION: 'us-east-1',
      AWS_DEFAULT_REGION: 'us-east-1',
      AWS_EC2_METADATA_DISABLED: 'true',
      AWS_DISABLE_HOST_PREFIX_INJECTION: 'true',
      CDK_DISABLE_VERSION_CHECK: '1',
      CDK_DEFAULT_ACCOUNT: '000000000000',
      CDK_DEFAULT_REGION: 'us-east-1',
    });
  });

  it('removes every credential and profile variable', () => {
    const { remove } = buildEmulatorEnv(settings);
    for (const name of ['AWS_PROFILE', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_ROLE_ARN', 'AWS_WEB_IDENTITY_TOKEN_FILE']) {
      expect(remove).toContain(name);
    }
    expect(remove).toEqual([...CREDENTIAL_VARIABLES]);
  });

  it('deletes real credentials, sets emulator values, and reports only the names it removed', () => {
    const target: ProcessEnv = {
      AWS_PROFILE: 'real-profile',
      AWS_ACCESS_KEY_ID: 'AKIAREALREALREALREAL',
      AWS_SECRET_ACCESS_KEY: 'super-secret-value',
      PATH: '/bin',
    };
    const removed = applyEmulatorEnv(target, buildEmulatorEnv(settings));
    expect(removed.sort()).toEqual(['AWS_ACCESS_KEY_ID', 'AWS_PROFILE', 'AWS_SECRET_ACCESS_KEY']);
    expect(JSON.stringify(removed)).not.toContain('super-secret-value');
    expect(target.AWS_PROFILE).toBeUndefined();
    expect(target.AWS_ACCESS_KEY_ID).toBeUndefined();
    expect(target.AWS_ENDPOINT_URL).toBe('https://127.0.0.1:9297');
    expect(target.PATH).toBe('/bin');
  });

  it('with emulator mode off nothing changes: the env is never touched without a request', () => {
    const env: ProcessEnv = { AWS_PROFILE: 'real', PATH: '/bin' };
    const before = JSON.stringify(env);
    expect(isEmulatorTargetRequested('beta', env)).toBe(false);
    expect(JSON.stringify(env)).toBe(before);
  });
});

describe('needsRelaunch', () => {
  const settings = readEmulatorSettings(baseEnv(), { platform: 'win32' });
  const plan = buildEmulatorEnv(settings);

  it('relaunches when Node was started without the emulator CA', () => {
    expect(needsRelaunch({}, plan)).toBe(true);
    expect(needsRelaunch({ NODE_EXTRA_CA_CERTS: 'C:/other/ca.pem' }, plan)).toBe(true);
  });

  it('does not relaunch once the CA is in place or the marker is set', () => {
    expect(needsRelaunch({ NODE_EXTRA_CA_CERTS: 'C:/emu/ca.pem' }, plan)).toBe(false);
    expect(needsRelaunch({ [RELAUNCH_MARKER_VAR]: '1' }, plan)).toBe(false);
  });
});

describe('readEmulatorSettings version (fidelity report label)', () => {
  const env = (extra: Record<string, string> = {}) => ({
    INFRA_AWS_EMULATOR_HOST_ENDPOINT: 'https://127.0.0.1:9297',
    INFRA_AWS_EMULATOR_CA_BUNDLE: 'C:/emu/ca.pem',
    INFRA_AWS_EMULATOR_CREDENTIALS_FILE: 'C:/emu/emulator_credentials',
    INFRA_AWS_EMULATOR_CONFIG_FILE: 'C:/emu/config',
    ...extra,
  });

  it('is read when present', () => {
    expect(readEmulatorSettings(env({ INFRA_AWS_EMULATOR_VERSION: ' 1.0.338 ' }), { platform: 'win32' }).version).toBe('1.0.338');
  });

  it('is optional: other commands work without it', () => {
    const settings = readEmulatorSettings(env(), { platform: 'win32' });
    expect(settings.version).toBeUndefined();
    expect('version' in settings).toBe(false);
  });
});

