import { AiProviderInputError, resolveAiProviderInputs } from '../init-inputs';
import type { AiProviderInputSpec } from '../manifest-types';

const secretSpec: AiProviderInputSpec = {
  name: 'api_key',
  env_alias: 'MOCK_API_KEY',
  secret: true,
  prompt: 'Enter key',
  validation: '^sk-[a-zA-Z0-9]+$',
};
const regionSpec: AiProviderInputSpec = {
  name: 'region',
  secret: false,
  prompt: 'Region',
  default: 'us-east-1',
};

describe('resolveAiProviderInputs', () => {
  it('prefers env over --input over default', async () => {
    const r = await resolveAiProviderInputs([secretSpec, regionSpec], {
      env: { MOCK_API_KEY: 'sk-fromenv' },
      inputFileValues: { api_key: 'sk-fromfile', region: 'eu-west-1' },
    });
    expect(r.values.api_key).toBe('sk-fromenv');
    expect(r.values.region).toBe('eu-west-1');
  });

  it('falls back to --input when env absent', async () => {
    const r = await resolveAiProviderInputs([secretSpec], {
      env: {},
      inputFileValues: { api_key: 'sk-fromfile' },
    });
    expect(r.values.api_key).toBe('sk-fromfile');
  });

  it('falls back to default when env and --input absent', async () => {
    const r = await resolveAiProviderInputs([regionSpec], { env: {} });
    expect(r.values.region).toBe('us-east-1');
  });

  it('prompts when interactive and otherwise unresolved', async () => {
    const prompt = jest.fn().mockResolvedValue('sk-prompted');
    const r = await resolveAiProviderInputs([secretSpec], { env: {}, prompt });
    expect(prompt).toHaveBeenCalledWith(secretSpec);
    expect(r.values.api_key).toBe('sk-prompted');
  });

  it('does not prompt under ni and throws for missing required', async () => {
    const prompt = jest.fn();
    await expect(
      resolveAiProviderInputs([secretSpec], { env: {}, ni: true, prompt }),
    ).rejects.toBeInstanceOf(AiProviderInputError);
    expect(prompt).not.toHaveBeenCalled();
  });

  it('enforces validation regex with a clear error', async () => {
    await expect(
      resolveAiProviderInputs([secretSpec], { env: { MOCK_API_KEY: 'bad key' } }),
    ).rejects.toThrow(/does not match required pattern/);
  });

  it('splits secrets and non-secrets', async () => {
    const r = await resolveAiProviderInputs([secretSpec, regionSpec], {
      env: { MOCK_API_KEY: 'sk-abc123' },
    });
    expect(r.secrets).toEqual({ api_key: 'sk-abc123' });
    expect(r.nonSecrets).toEqual({ region: 'us-east-1' });
  });

  it('does not prompt for optional secret inputs during initial resolve', async () => {
    const optionalKey: AiProviderInputSpec = {
      name: 'api_key',
      secret: true,
      required: false,
      env_alias: 'CURSOR_API_KEY',
      prompt: 'Cursor API key',
    };
    const prompt = jest.fn();
    const r = await resolveAiProviderInputs([optionalKey], { env: {}, prompt });
    expect(prompt).not.toHaveBeenCalled();
    expect(r.values).toEqual({});
  });
});

