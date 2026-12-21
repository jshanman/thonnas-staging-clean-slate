/**
 * Dedicated validator for thonnas-ai.json convention files.
 * Used by discover --with-validation and by setup; not part of PackageValidator.
 * @intent Validate thonnas-ai.json convention file against embedded schema (AC-1.4, AC-2.3).
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import Ajv, { ValidateFunction } from 'ajv';
import addFormats from 'ajv-formats';
import { readCliSchemaAsset } from '../config/lib/schema-loader';

let cachedValidator: ValidateFunction | null = null;

/**
 * Load and compile the thonnas-ai schema (cached).
 */
async function getValidator(): Promise<ValidateFunction> {
  if (cachedValidator) return cachedValidator;
  let schema: object;
  try {
    const text = await readCliSchemaAsset('thonnas-ai.schema.json');
    schema = JSON.parse(text) as object;
  } catch (e) {
    throw new Error(
      `thonnas-ai schema not found: ${(e as Error).message}`,
    );
  }
  const ajv = new Ajv({ strict: true, allErrors: true });
  addFormats(ajv);
  cachedValidator = ajv.compile(schema);
  return cachedValidator;
}

export interface ThonnasAiValidationResult {
  valid: boolean;
  errors?: string[];
}

/**
 * Validate a parsed thonnas-ai.json object against the embedded schema.
 * @param data Parsed JSON object (optional providers.models / providers.strategies, optional use_cases)
 * @returns Result with valid flag and optional error messages
 */
export async function validateThonnasAi(data: unknown): Promise<ThonnasAiValidationResult> {
  const validate = await getValidator();
  const ok = validate(data);
  if (ok) return { valid: true };
  const errors = (validate.errors || []).map(
    (e) => `${e.instancePath || '/'}: ${e.message}`
  );
  return { valid: false, errors };
}

/**
 * Validate thonnas-ai.json from an optional custom schema path (e.g. --schema).
 * Used when filename is not thonnas-ai.json or when caller supplies a schema.
 */
export async function validateWithSchema(
  data: unknown,
  schemaPath: string
): Promise<ThonnasAiValidationResult> {
  if (!(await fs.pathExists(schemaPath))) {
    throw new Error(`Schema file not found: ${schemaPath}`);
  }
  const schema = await fs.readJson(schemaPath);
  const ajv = new Ajv({ strict: true, allErrors: true });
  addFormats(ajv);
  const validate = ajv.compile(schema);
  const ok = validate(data);
  if (ok) return { valid: true };
  const errors = (validate.errors || []).map(
    (e) => `${e.instancePath || '/'}: ${e.message}`
  );
  return { valid: false, errors };
}

/**
 * Strategy short names under providers.strategies and use_cases.ideal_model_strategy infer
 * canonical registry keys ai.model.<short>. Cross-checking against architecture-thonnas/spec/strategies
 * is optional CLI policy; schema does not enforce registry membership.
 */

