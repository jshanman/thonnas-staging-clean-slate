import {
  ModelResolutionError,
  resolveModel,
  costRank,
  modelPassesConstraints,
} from '../capability';
import type { AiProviderCapability } from '../capability-schema';
import type { AiUseCasesConfig } from '../use-cases-schema';

const capability: AiProviderCapability = {
  providers: {
    models: {
      'cloud-fast': { cost: 'low', quality: 'med', source: 'cloud' },
      'cloud-smart': { cost: 'high', quality: 'high', source: 'cloud' },
      'local-fast': { cost: 'low', quality: 'low', source: 'local' },
      'qwen2.5-coder': { cost: 'med', quality: 'high', source: 'local' },
      'gemma4:latest': { cost: 'low', quality: 'med', source: 'local' },
    },
    strategies: {
      'fast-coding': [
        { model: 'qwen2.5-coder', temperature: 0.1 },
        { model: 'gemma4:latest', temperature: 0.2 },
        { model: 'local-fast' },
      ],
      architecture: [{ model: 'cloud-smart', temperature: 0.7 }, { model: 'local-fast' }],
      balanced: [{ model: 'cloud-fast' }],
    },
  },
};

const useCases: AiUseCasesConfig = {
  use_cases: {
    patch_merge: { ideal_model_strategy: ['architecture', 'fast-coding'] },
    patch_validation: { ideal_model_strategy: ['fast-coding', 'balanced'] },
    module_removal: { ideal_model_strategy: ['fast-coding', 'balanced'] },
  },
};

describe('resolveModel', () => {
  it('explicit model flag wins outright', async () => {
    const r = await resolveModel({
      capability,
      model: 'whatever-pinned',
      useCase: 'patch_merge',
      useCases,
    });
    expect(r).toEqual({ model: 'whatever-pinned', source: 'flag' });
  });

  it('strategy flag picks the first step + propagates temperature', async () => {
    const r = await resolveModel({ capability, strategy: 'architecture' });
    expect(r).toEqual({
      model: 'cloud-smart',
      temperature: 0.7,
      source: 'strategy',
      strategy: 'architecture',
    });
  });

  it('use case tries strategies in order (first hit wins)', async () => {
    const r = await resolveModel({ capability, useCase: 'patch_merge', useCases });
    expect(r.model).toBe('cloud-smart');
    expect(r.source).toBe('use-case');
    expect(r.strategy).toBe('architecture');
  });

  it('source=local constraint skips cloud steps within a strategy', async () => {
    const r = await resolveModel({
      capability,
      useCase: 'patch_merge',
      useCases,
      constraints: { source: 'local' },
    });
    expect(r.model).toBe('local-fast');
    expect(r.strategy).toBe('architecture');
  });

  it('maxCost constraint filters out high-cost steps', async () => {
    const r = await resolveModel({
      capability,
      strategy: 'architecture',
      constraints: { maxCost: 'low' },
    });
    // cloud-smart is high cost → skipped; local-fast is low → chosen
    expect(r.model).toBe('local-fast');
  });

  it('falls through to default_model when no step passes constraints', async () => {
    const r = await resolveModel({
      capability,
      strategy: 'balanced', // only cloud-fast (cloud)
      constraints: { source: 'local' },
      defaultModel: 'codellama:7b',
    });
    expect(r).toEqual({ model: 'codellama:7b', temperature: undefined, source: 'default' });
  });

  it('falls through to default for unknown use case', async () => {
    const r = await resolveModel({ capability, useCase: 'nope', useCases, defaultModel: 'd' });
    expect(r.source).toBe('default');
    expect(r.model).toBe('d');
  });

  it('throws when nothing resolves and no default is given', async () => {
    await expect(
      resolveModel({ capability, strategy: 'balanced', constraints: { source: 'local' } }),
    ).rejects.toThrow(ModelResolutionError);
  });

  it('skips unavailable first-choice model and picks next available', async () => {
    const available = new Set(['gemma4:latest']);
    const r = await resolveModel({
      capability,
      useCase: 'patch_validation',
      useCases,
      defaultModel: 'gemma4:latest',
      isModelAvailable: async (model) => available.has(model),
    });
    expect(r.model).toBe('gemma4:latest');
    expect(r.source).toBe('use-case');
    expect(r.strategy).toBe('fast-coding');
    expect(r.temperature).toBe(0.2);
  });

  it('still selects preferred model when it is available', async () => {
    const available = new Set(['qwen2.5-coder', 'gemma4:latest']);
    const r = await resolveModel({
      capability,
      useCase: 'patch_validation',
      useCases,
      defaultModel: 'gemma4:latest',
      isModelAvailable: async (model) => available.has(model),
    });
    expect(r.model).toBe('qwen2.5-coder');
    expect(r.temperature).toBe(0.1);
  });

  it('falls through to provider default_model when no strategy model is available', async () => {
    const r = await resolveModel({
      capability,
      useCase: 'patch_validation',
      useCases,
      defaultModel: 'provider-default',
      isModelAvailable: async () => false,
    });
    expect(r).toEqual({ model: 'provider-default', temperature: undefined, source: 'default' });
  });
});

describe('constraint helpers', () => {
  it('ranks cost low < med < high', () => {
    expect(costRank('low')).toBeLessThan(costRank('med'));
    expect(costRank('med')).toBeLessThan(costRank('high'));
  });

  it('passes when no constraints', () => {
    expect(modelPassesConstraints({ source: 'cloud', cost: 'high' })).toBe(true);
  });

  it('rejects missing spec under constraints', () => {
    expect(modelPassesConstraints(undefined, { source: 'local' })).toBe(false);
  });

  it('enforces source and maxCost', () => {
    expect(
      modelPassesConstraints({ source: 'local', cost: 'low' }, { source: 'local', maxCost: 'low' }),
    ).toBe(true);
    expect(modelPassesConstraints({ source: 'cloud', cost: 'low' }, { source: 'local' })).toBe(
      false,
    );
    expect(modelPassesConstraints({ source: 'local', cost: 'high' }, { maxCost: 'med' })).toBe(
      false,
    );
  });
});

