/**
 * Host AI Provider — CLI default use-case → strategy mapping
 *
 * Bundled fallback used when no project-level `thonnas-ai` use-cases override is
 * present. Strategy names are abstract (provider-agnostic); each provider lib
 * maps these names to concrete models in its own `thonnas-ai.json`.
 */

import { AiUseCasesConfig } from './use-cases-schema';

// @intent Provide CLI-bundled default use-case strategies (provider-agnostic)
export const DEFAULT_AI_USE_CASES: AiUseCasesConfig = {
  use_cases: {
    // Internal CLI patching/wiring operations.
    module_removal: { ideal_model_strategy: ['fast-coding', 'balanced'] },
    wiring_extraction: { ideal_model_strategy: ['balanced', 'fast-coding'] },
    patch_merge: { ideal_model_strategy: ['balanced', 'high-thinking'] },
    patch_validation: { ideal_model_strategy: ['fast-coding', 'balanced'] },
    // Lifecycle planning operations.
    'planning.architecture': { ideal_model_strategy: ['architecture', 'high-thinking'] },
  },
};

