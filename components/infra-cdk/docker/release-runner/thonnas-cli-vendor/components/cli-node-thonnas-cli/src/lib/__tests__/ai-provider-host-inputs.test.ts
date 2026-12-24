import * as path from 'path';
import { PackageParser } from '../package-parser';
import type { AiProviderManifest } from '../ai-provider-host';

const FIXTURES = path.join(__dirname, 'fixtures', 'ai-provider-host');

function fixture(name: string): string {
  return path.join(FIXTURES, name, 'thonnas-package.json');
}

describe('ai_provider inputs[] schema', () => {
  it('accepts a secret input with env_alias and validation regex', async () => {
    const pkg = await PackageParser.parseThonnasPackage(fixture('valid-ai-provider'), {
      strict: false,
    });
    const ai = pkg.thonnas.ai_provider as AiProviderManifest;
    const secretInput = ai.inputs?.find((i) => i.name === 'api_key');
    expect(secretInput).toBeDefined();
    expect(secretInput?.secret).toBe(true);
    expect(secretInput?.env_alias).toBe('MOCK_API_KEY');
    expect(secretInput?.validation).toBe('^sk-[a-zA-Z0-9]+$');
  });

  it('accepts a non-secret input with a default value', async () => {
    const pkg = await PackageParser.parseThonnasPackage(fixture('valid-ai-provider'), {
      strict: false,
    });
    const ai = pkg.thonnas.ai_provider as AiProviderManifest;
    const plainInput = ai.inputs?.find((i) => i.name === 'region');
    expect(plainInput).toBeDefined();
    expect(plainInput?.secret).toBe(false);
    expect(plainInput?.default).toBe('us-east-1');
  });

  it('rejects an input missing the required secret flag', async () => {
    await expect(
      PackageParser.parseThonnasPackage(fixture('invalid-input-missing-secret'), {
        strict: false,
      }),
    ).rejects.toThrow(/secret|prompt/);
  });
});

