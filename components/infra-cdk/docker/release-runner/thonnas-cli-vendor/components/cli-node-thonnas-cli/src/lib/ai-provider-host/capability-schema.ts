/**
 * Host AI Provider — capability model (`thonnas-ai.json` provider half)
 *
 * A provider lib declares the concrete models it exposes and named strategies
 * (ordered {model, temperature} fallbacks). Consumers reference strategy names,
 * never concrete models, so the CLI stays provider-agnostic.
 *
 * The inline schema here is the runtime source of truth (mirrors
 * `src/config/schemas/thonnas-ai.schema.json`, kept in lockstep by tests),
 * following the same pattern as PackageParser's inline package schema.
 */

import * as fs from 'fs-extra';
import Ajv from 'ajv';

export type AiModelCost = 'free' | 'low' | 'med' | 'high';
export type AiModelQuality = 'low' | 'med' | 'high';
export type AiModelSource = 'cloud' | 'local';

export interface AiModelSpec {
  cost: AiModelCost;
  quality: AiModelQuality;
  source: AiModelSource;
  /** Optional per-model call timeout (seconds). */
  call_timeout_secs?: number;
}

export interface AiStrategyStep {
  model: string;
  temperature?: number;
}

export interface AiProviderCapability {
  providers: {
    /** Default timeout for model calls when a model has no override. */
    call_timeout_secs?: number;
    models: Record<string, AiModelSpec>;
    strategies: Record<string, AiStrategyStep[]>;
  };
}

// @intent Define runtime AJV schema for thonnas-ai.json (providers + use_cases)
// Mirrors src/config/schemas/thonnas-ai.schema.json exactly (lockstep test).
// Both halves are optional at the schema level: a provider lib declares `providers`
// (models + strategies), a component declares `use_cases`. Provider-capability
// callers enforce the providers half via validateProviderCapability's runtime guard.
export const THONNAS_AI_CAPABILITY_SCHEMA = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  $id: 'https://thonnas.dev/schemas/thonnas-ai.schema.json',
  title: 'Thonnas AI Provider Capability',
  type: 'object',
  additionalProperties: false,
  properties: {
    $schema: { type: 'string' },
    providers: {
      type: 'object',
      additionalProperties: false,
      properties: {
        call_timeout_secs: {
          type: 'integer',
          minimum: 1,
          maximum: 3600,
          description: 'Default timeout for model calls when a model has no override',
        },
        models: {
          type: 'object',
          minProperties: 1,
          additionalProperties: {
            type: 'object',
            required: ['cost', 'quality', 'source'],
            additionalProperties: false,
            properties: {
              cost: { type: 'string', enum: ['free', 'low', 'med', 'high'] },
              quality: { type: 'string', enum: ['low', 'med', 'high'] },
              source: { type: 'string', enum: ['cloud', 'local'] },
              call_timeout_secs: {
                type: 'integer',
                minimum: 1,
                maximum: 3600,
                description: 'Optional per-model call timeout override',
              },
            },
          },
        },
        strategies: {
          type: 'object',
          minProperties: 1,
          additionalProperties: {
            type: 'array',
            minItems: 1,
            items: {
              type: 'object',
              required: ['model'],
              additionalProperties: false,
              properties: {
                model: { type: 'string' },
                temperature: { type: 'number', minimum: 0, maximum: 2 },
              },
            },
          },
        },
      },
    },
    use_cases: {
      type: 'object',
      additionalProperties: {
        type: 'object',
        required: ['ideal_model_strategy'],
        additionalProperties: false,
        properties: {
          description: { type: 'string' },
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

/** Error thrown when a provider capability document fails validation. */
export class ProviderCapabilityValidationError extends Error {
  constructor(message: string, public readonly filePath?: string) {
    super(message);
    this.name = 'ProviderCapabilityValidationError';
  }
}

const ajv = new Ajv({ allErrors: true });
const validateFn = ajv.compile(THONNAS_AI_CAPABILITY_SCHEMA as Record<string, unknown>);

// @intent Validate an in-memory capability doc and cross-check strategy refs
export function validateProviderCapability(
  data: unknown,
  filePath?: string,
): AiProviderCapability {
  const valid = validateFn(data);
  if (!valid) {
    const messages = (validateFn.errors || []).map(
      (err) => `${err.instancePath || err.schemaPath}: ${err.message}`,
    );
    throw new ProviderCapabilityValidationError(
      `thonnas-ai.json validation failed:\n${messages.join('\n')}`,
      filePath,
    );
  }

  const cap = data as AiProviderCapability;
  // @intent Enforce the providers half (optional in schema) for capability docs
  if (!cap.providers || !cap.providers.models || !cap.providers.strategies) {
    throw new ProviderCapabilityValidationError(
      'thonnas-ai.json provider capability requires providers.models and providers.strategies',
      filePath,
    );
  }
  const modelNames = new Set(Object.keys(cap.providers.models));
  for (const [strategyName, steps] of Object.entries(cap.providers.strategies)) {
    for (const step of steps) {
      if (!modelNames.has(step.model)) {
        throw new ProviderCapabilityValidationError(
          `Strategy "${strategyName}" references unknown model "${step.model}"`,
          filePath,
        );
      }
    }
  }
  return cap;
}

// @intent Read and validate a provider capability file from disk
export async function loadAndValidateProviderCapability(
  filePath: string,
): Promise<AiProviderCapability> {
  if (!(await fs.pathExists(filePath))) {
    throw new ProviderCapabilityValidationError(
      `Capability file not found: ${filePath}`,
      filePath,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(await fs.readFile(filePath, 'utf-8'));
  } catch (error) {
    throw new ProviderCapabilityValidationError(
      `Failed to parse JSON: ${(error as Error).message}`,
      filePath,
    );
  }
  return validateProviderCapability(parsed, filePath);
}

