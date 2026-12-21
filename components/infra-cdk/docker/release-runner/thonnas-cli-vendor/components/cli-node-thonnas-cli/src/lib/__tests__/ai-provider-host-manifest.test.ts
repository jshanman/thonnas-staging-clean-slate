import * as path from 'path';
import { PackageParser } from '../package-parser';
import type { AiProviderManifest } from '../ai-provider-host';

const FIXTURES = path.join(__dirname, 'fixtures', 'ai-provider-host');

function fixture(name: string): string {
  return path.join(FIXTURES, name, 'thonnas-package.json');
}

describe('ai_provider manifest schema (thonnas-package.json)', () => {
  it('accepts a valid ai-provider lib manifest with inputs', async () => {
    const pkg = await PackageParser.parseThonnasPackage(fixture('valid-ai-provider'), {
      strict: false,
    });
    expect(pkg.thonnas.package_type).toBe('lib');
    expect(pkg.thonnas.lib_type).toBe('ai-provider');

    const ai = pkg.thonnas.ai_provider as AiProviderManifest;
    expect(ai.default_model).toBe('mock-default');
    expect(ai.rules_format).toBe('agentsmd');
    expect(ai.runtime_entry).toBe('dist/runtime.js');
    expect(ai.inputs).toHaveLength(2);
    expect(ai.inputs?.[0]).toMatchObject({ name: 'api_key', secret: true });
  });

  it('rejects an unknown rules_format', async () => {
    await expect(
      PackageParser.parseThonnasPackage(fixture('invalid-bad-rules-format'), {
        strict: false,
      }),
    ).rejects.toThrow(/rules_format/);
  });

  it('rejects a manifest missing runtime_entry', async () => {
    await expect(
      PackageParser.parseThonnasPackage(fixture('invalid-missing-runtime-entry'), {
        strict: false,
      }),
    ).rejects.toThrow(/runtime_entry/);
  });

  it('rejects an input missing the required secret flag', async () => {
    await expect(
      PackageParser.parseThonnasPackage(fixture('invalid-input-missing-secret'), {
        strict: false,
      }),
    ).rejects.toThrow(/secret|prompt/);
  });

  it('accepts prerequisite metadata on ai_provider', async () => {
    const pkg = await PackageParser.parseThonnasPackage(fixture('valid-ai-provider-prerequisite'), {
      strict: false,
    });
    const ai = pkg.thonnas.ai_provider as AiProviderManifest;
    expect(ai.prerequisite).toMatchObject({
      kind: 'path_command',
      command: 'cursor-agent',
      auto_install: true,
      docs_url: expect.stringContaining('cursor.com'),
    });
    expect(ai.prerequisite?.setup_instructions).toHaveLength(2);
  });

  it('accepts prerequisite install map on ai_provider', async () => {
    const pkg = await PackageParser.parseThonnasPackage(
      fixture('valid-ai-provider-prerequisite-install'),
      { strict: false },
    );
    const ai = pkg.thonnas.ai_provider as AiProviderManifest;
    expect(ai.prerequisite?.install?.linux).toMatchObject({
      shell: 'bash',
      script: expect.stringContaining('cursor.com'),
    });
    expect(ai.prerequisite?.install?.win32?.shell).toBe('powershell');
  });
});

