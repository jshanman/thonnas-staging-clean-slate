import { describe, expect, it, jest } from '@jest/globals';
import type { EmulatorSettings } from './emulator-config';
import { EmulatorGuardError, assertEmulatorIdentity } from './identity-guard';

const settings: EmulatorSettings = {
  endpoint: 'https://127.0.0.1:9297',
  caBundle: 'C:/emu/ca.pem',
  credentialsFile: 'C:/emu/emulator_credentials',
  configFile: 'C:/emu/config',
  region: 'us-east-1',
};

const good = { Account: '000000000000', Arn: 'arn:aws:iam::000000000000:user/emulator' };
const readCa = () => 'PEM';

describe('assertEmulatorIdentity', () => {
  it('passes when the emulator is reachable and identifies as itself', async () => {
    const probe = jest.fn(async (_endpoint: string, _ca: string) => undefined);
    const identity = await assertEmulatorIdentity(settings, { probe, fetchIdentity: async () => good, readCa });
    expect(identity).toEqual(good);
    expect(probe).toHaveBeenCalledWith('https://127.0.0.1:9297', 'PEM');
  });

  it('fails with a clear message when the endpoint is unreachable, without fetching identity', async () => {
    const fetchIdentity = jest.fn(async () => good);
    await expect(
      assertEmulatorIdentity(settings, {
        probe: async () => {
          throw new Error('connect ECONNREFUSED 127.0.0.1:9297');
        },
        fetchIdentity,
        readCa,
      }),
    ).rejects.toThrow(/not reachable at https:\/\/127\.0\.0\.1:9297.*Nothing was sent to real AWS.*no fallback/s);
    expect(fetchIdentity).not.toHaveBeenCalled();
  });

  it('refuses a real-looking account', async () => {
    await expect(
      assertEmulatorIdentity(settings, {
        probe: async () => undefined,
        fetchIdentity: async () => ({ Account: '123456789012', Arn: 'arn:aws:iam::123456789012:user/alice' }),
        readCa,
      }),
    ).rejects.toThrow(/Refusing to continue.*123456789012.*No deploy was started/s);
  });

  it('refuses the right account with the wrong principal', async () => {
    await expect(
      assertEmulatorIdentity(settings, {
        probe: async () => undefined,
        fetchIdentity: async () => ({ Account: '000000000000', Arn: 'arn:aws:iam::000000000000:role/someone' }),
        readCa,
      }),
    ).rejects.toThrow(EmulatorGuardError);
  });

  it('wraps identity lookup failures and unreadable CA files', async () => {
    await expect(
      assertEmulatorIdentity(settings, {
        probe: async () => undefined,
        fetchIdentity: async () => {
          throw new Error('InvalidClientTokenId');
        },
        readCa,
      }),
    ).rejects.toThrow(/Could not verify the emulator identity.*InvalidClientTokenId.*No deploy was started/s);

    await expect(
      assertEmulatorIdentity(settings, {
        probe: async () => undefined,
        fetchIdentity: async () => good,
        readCa: () => {
          throw new Error('ENOENT');
        },
      }),
    ).rejects.toThrow(/Cannot read the emulator CA bundle at C:\/emu\/ca\.pem/);
  });
});

