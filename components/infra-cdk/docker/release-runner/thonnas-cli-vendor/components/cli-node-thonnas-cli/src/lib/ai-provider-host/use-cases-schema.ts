/**
 * Host AI Provider — consumer intent model (`thonnas-ai.json` consumer half)
 *
 * Maps CLI/lifecycle use cases to an ordered list of strategy names. The CLI
 * resolves a use case → strategy → provider model at call time. This keeps
 * consumers decoupled from concrete model names.
 *
 * The inline schema is the runtime source of truth (mirrors
 * `src/config/schemas/thonnas-ai-use-cases.schema.json`, kept in lockstep by
 * tests).
 */

import Ajv from 'ajv';

export interface AiUseCaseSpec {
  /** Ordered strategy names tried in turn (first available wins). */
  ideal_model_strategy: string[];
}

export interface AiUseCasesConfig {
  use_cases: Record<string, AiUseCaseSpec>;
}

// @intent Define runtime AJV schema for consumer use-case → strategy mapping
export const THONNAS_AI_USE_CASES_SCHEMA = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  $id: 'https://thonnas.dev/schemas/thonnas-ai-use-cases.schema.json',
  title: 'Thonnas AI Use Cases',
  type: 'object',
  required: ['use_cases'],
  additionalProperties: true,
  properties: {
    use_cases: {
      type: 'object',
      minProperties: 1,
      additionalProperties: {
        type: 'object',
        required: ['ideal_model_strategy'],
        additionalProperties: false,
        properties: {
          ideal_model_strategy: {
            type: 'array',
            minItems: 1,
            items: { type: 'string' },
          },
        },
      },
    },
  },
} as const;

/** Error thrown when a use-cases document fails validation. */
export class UseCasesValidationError extends Error {
  constructor(message: string, public readonly filePath?: string) {
    super(message);
    this.name = 'UseCasesValidationError';
  }
}

const ajv = new Ajv({ allErrors: true });
const validateFn = ajv.compile(THONNAS_AI_USE_CASES_SCHEMA as Record<string, unknown>);

// @intent Validate an in-memory use-cases mapping document
export function validateUseCases(
  data: unknown,
  filePath?: string,
): AiUseCasesConfig {
  const valid = validateFn(data);
  if (!valid) {
    const messages = (validateFn.errors || []).map(
      (err) => `${err.instancePath || err.schemaPath}: ${err.message}`,
    );
    throw new UseCasesValidationError(
      `thonnas-ai use_cases validation failed:\n${messages.join('\n')}`,
      filePath,
    );
  }
  return data as AiUseCasesConfig;
}

