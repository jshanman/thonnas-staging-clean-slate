import { mergeUseCases } from '../capability';
import { DEFAULT_AI_USE_CASES } from '../default-use-cases';
import type { AiUseCasesConfig } from '../use-cases-schema';

describe('mergeUseCases', () => {
  it('returns base when no override', () => {
    expect(mergeUseCases(DEFAULT_AI_USE_CASES)).toBe(DEFAULT_AI_USE_CASES);
  });

  it('override replaces a use case and adds new ones, leaving others intact', () => {
    const override: AiUseCasesConfig = {
      use_cases: {
        patch_merge: { ideal_model_strategy: ['architecture'] },
        custom_op: { ideal_model_strategy: ['fast-coding'] },
      },
    };
    const merged = mergeUseCases(DEFAULT_AI_USE_CASES, override);

    expect(merged.use_cases.patch_merge.ideal_model_strategy).toEqual(['architecture']);
    expect(merged.use_cases.custom_op.ideal_model_strategy).toEqual(['fast-coding']);
    expect(merged.use_cases.module_removal).toEqual(DEFAULT_AI_USE_CASES.use_cases.module_removal);
  });

  it('does not mutate the base', () => {
    const before = JSON.stringify(DEFAULT_AI_USE_CASES);
    mergeUseCases(DEFAULT_AI_USE_CASES, { use_cases: { patch_merge: { ideal_model_strategy: ['x'] } } });
    expect(JSON.stringify(DEFAULT_AI_USE_CASES)).toBe(before);
  });
});

