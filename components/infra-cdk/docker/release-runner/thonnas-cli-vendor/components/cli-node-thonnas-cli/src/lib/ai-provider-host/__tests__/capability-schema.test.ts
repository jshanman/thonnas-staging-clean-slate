import * as fs from 'fs-extra';
import * as path from 'path';
import {
  THONNAS_AI_CAPABILITY_SCHEMA,
  ProviderCapabilityValidationError,
  loadAndValidateProviderCapability,
  validateProviderCapability,
} from '../capability-schema';

const FIXTURES = path.join(__dirname, '..', '..', '__tests__', 'fixtures', 'ai-provider-host');
const PUBLISHED_SCHEMA = path.join(
  __dirname,
  '..',
  '..',
  '..',
  'config',
  'schemas',
  'thonnas-ai.schema.json',
);

describe('provider capability (thonnas-ai.json)', () => {
  it('validates a well-formed capability document', async () => {
    const cap = await loadAndValidateProviderCapability(
      path.join(FIXTURES, 'thonnas-ai.valid.json'),
    );
    expect(Object.keys(cap.providers.models)).toContain('mock-smart');
    expect(cap.providers.strategies['balanced']).toHaveLength(2);
  });

  it('rejects an invalid model source enum', async () => {
    await expect(
      loadAndValidateProviderCapability(
        path.join(FIXTURES, 'thonnas-ai.invalid-source.json'),
      ),
    ).rejects.toBeInstanceOf(ProviderCapabilityValidationError);
  });

  it('rejects a strategy that references an unknown model', async () => {
    await expect(
      loadAndValidateProviderCapability(
        path.join(FIXTURES, 'thonnas-ai.unknown-model-ref.json'),
      ),
    ).rejects.toThrow(/unknown model/);
  });

  it('rejects a non-object payload', () => {
    expect(() => validateProviderCapability(null)).toThrow(
      ProviderCapabilityValidationError,
    );
  });

  it('keeps the inline runtime schema in lockstep with the published JSON schema', () => {
    const published = JSON.parse(fs.readFileSync(PUBLISHED_SCHEMA, 'utf-8'));
    expect(published).toEqual(THONNAS_AI_CAPABILITY_SCHEMA);
  });
});

