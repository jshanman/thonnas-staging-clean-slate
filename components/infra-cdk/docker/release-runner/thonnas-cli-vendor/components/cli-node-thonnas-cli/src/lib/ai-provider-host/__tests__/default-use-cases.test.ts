import * as fs from 'fs-extra';
import * as path from 'path';
import { DEFAULT_AI_USE_CASES } from '../default-use-cases';
import {
  THONNAS_AI_USE_CASES_SCHEMA,
  UseCasesValidationError,
  validateUseCases,
} from '../use-cases-schema';

const PUBLISHED_SCHEMA = path.join(
  __dirname,
  '..',
  '..',
  '..',
  'config',
  'schemas',
  'thonnas-ai-use-cases.schema.json',
);

describe('consumer use-cases (thonnas-ai use_cases)', () => {
  it('the bundled default mapping is schema-valid', () => {
    const result = validateUseCases(DEFAULT_AI_USE_CASES);
    expect(result.use_cases['patch_merge'].ideal_model_strategy[0]).toBe('balanced');
  });

  it('every default use case lists at least one strategy and no concrete model names', () => {
    // Provider-agnostic: strategy names are abstract; concrete models live only
    // in each provider's thonnas-ai.json, never in the CLI default mapping.
    const abstractStrategies = new Set([
      'fast-coding',
      'balanced',
      'high-thinking',
      'architecture',
      'reasoning',
    ]);
    for (const [name, spec] of Object.entries(DEFAULT_AI_USE_CASES.use_cases)) {
      expect(name).toEqual(expect.any(String));
      expect(spec.ideal_model_strategy.length).toBeGreaterThan(0);
      for (const strategy of spec.ideal_model_strategy) {
        expect(abstractStrategies.has(strategy)).toBe(true);
      }
    }
  });

  it('rejects a use case with an empty strategy list', () => {
    expect(() =>
      validateUseCases({ use_cases: { broken: { ideal_model_strategy: [] } } }),
    ).toThrow(UseCasesValidationError);
  });

  it('rejects a use case missing ideal_model_strategy', () => {
    expect(() => validateUseCases({ use_cases: { broken: {} } })).toThrow(
      UseCasesValidationError,
    );
  });

  it('keeps the inline runtime schema in lockstep with the published JSON schema', () => {
    const published = JSON.parse(fs.readFileSync(PUBLISHED_SCHEMA, 'utf-8'));
    expect(published).toEqual(THONNAS_AI_USE_CASES_SCHEMA);
  });
});

