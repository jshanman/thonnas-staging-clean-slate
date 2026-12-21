/**
 * Unit tests for thonnas-ai.json schema validation (validateThonnasAi, validateWithSchema).
 */

import { validateThonnasAi, validateWithSchema } from '../thonnas-ai-validator';
import * as path from 'path';
import * as fs from 'fs-extra';

const cat = (
  cost: 'free' | 'low' | 'med' | 'high' = 'med',
  quality: 'low' | 'med' | 'high' = 'med',
  source: 'local' | 'cloud' = 'local',
) => ({ cost, quality, source });

describe('thonnas-ai-validator', () => {
  const schemaPath = path.join(
    __dirname,
    '..',
    '..',
    'config',
    'schemas',
    'thonnas-ai.schema.json',
  );

  describe('validateThonnasAi (embedded schema)', () => {
    it('accepts valid empty object', async () => {
      const result = await validateThonnasAi({});
      expect(result.valid).toBe(true);
      expect(result.errors).toBeUndefined();
    });

    it('accepts providers (models map + strategies) and use_cases with short strategy names', async () => {
      const data = {
        providers: {
          models: {
            'claude-3-5-sonnet': cat('high', 'high', 'cloud'),
            'codellama:7b': cat('free', 'med', 'local'),
          },
          strategies: {
            'high-thinking': [{ model: 'claude-3-5-sonnet', temperature: 0.2 }],
            'fast-coding': [{ model: 'codellama:7b', temperature: 0.3 }],
          },
        },
        use_cases: {
          module_removal: {
            description: 'AI-assisted module removal',
            ideal_model_strategy: ['fast-coding', 'high-thinking'],
          },
        },
      };
      const result = await validateThonnasAi(data);
      expect(result.valid).toBe(true);
    });

    it('rejects legacy top-level provider key', async () => {
      const data = {
        provider: {
          'ai.model.x': [{ model: 'm' }],
        },
      };
      const result = await validateThonnasAi(data);
      expect(result.valid).toBe(false);
    });

    it('rejects strategy row without model', async () => {
      const data = {
        providers: {
          strategies: {
            test: [{}],
          },
        },
      };
      const result = await validateThonnasAi(data);
      expect(result.valid).toBe(false);
    });

    it('rejects cost on strategy row (belongs under providers.models only)', async () => {
      const data = {
        providers: {
          models: { x: cat() },
          strategies: {
            s: [{ model: 'x', cost: 'free', quality: 'low', source: 'local' }],
          },
        },
      };
      const result = await validateThonnasAi(data);
      expect(result.valid).toBe(false);
    });

    it('rejects invalid cost enum on providers.models entry', async () => {
      const data = {
        providers: {
          models: {
            x: { cost: 'invalid', quality: 'med', source: 'local' },
          },
        },
      };
      const result = await validateThonnasAi(data);
      expect(result.valid).toBe(false);
      expect(result.errors!.some((e) => e.includes('cost') || e.includes('enum'))).toBe(true);
    });

    it('rejects catalog entry missing cost, quality, or source', async () => {
      const data = {
        providers: {
          models: {
            x: { cost: 'free' },
          },
        },
      };
      const result = await validateThonnasAi(data);
      expect(result.valid).toBe(false);
    });

    it('rejects invalid source enum on providers.models entry', async () => {
      const data = {
        providers: {
          models: {
            x: { cost: 'free', quality: 'low', source: 'invalid' },
          },
        },
      };
      const result = await validateThonnasAi(data);
      expect(result.valid).toBe(false);
    });

    it('rejects use_cases entry without ideal_model_strategy', async () => {
      const data = {
        use_cases: {
          my_use_case: { description: 'Desc' },
        },
      };
      const result = await validateThonnasAi(data);
      expect(result.valid).toBe(false);
    });

    it('accepts providers.models-only for CLI catalog', async () => {
      const data = {
        providers: {
          models: {
            auto: cat('free', 'med', 'local'),
            'codellama:7b': cat('free', 'med', 'local'),
            'claude-4.5-sonnet': cat('high', 'high', 'cloud'),
          },
        },
      };
      const result = await validateThonnasAi(data);
      expect(result.valid).toBe(true);
    });

    it('rejects extra property on model catalog value', async () => {
      const data = {
        providers: {
          models: {
            a: { ...cat(), extra: true },
          },
        },
      };
      const result = await validateThonnasAi(data);
      expect(result.valid).toBe(false);
    });

    it('rejects root with invalid extra property', async () => {
      const data = {
        providers: { models: { a: cat() } },
        unknownTop: true,
      };
      const result = await validateThonnasAi(data);
      expect(result.valid).toBe(false);
    });

    it('accepts planning.requirements style use case key', async () => {
      const data = {
        use_cases: {
          'planning.requirements': {
            description: 'Requirements draft and aggregation',
            ideal_model_strategy: ['planning', 'fast-coding', 'balanced', 'high-thinking'],
          },
        },
      };
      const result = await validateThonnasAi(data);
      expect(result.valid).toBe(true);
    });
  });

  describe('validateWithSchema (custom schema path)', () => {
    it('accepts valid data when schema path is provided', async () => {
      if (!(await fs.pathExists(schemaPath))) {
        return;
      }
      const data = { providers: {}, use_cases: {} };
      const result = await validateWithSchema(data, schemaPath);
      expect(result.valid).toBe(true);
    });

    it('throws when schema file does not exist', async () => {
      await expect(
        validateWithSchema({}, path.join(__dirname, 'nonexistent-schema.json')),
      ).rejects.toThrow(/not found/);
    });
  });
});

