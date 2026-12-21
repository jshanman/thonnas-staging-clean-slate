/**
 * Enforce thonnas-ai.json providers.models allowlist when loading CLI AI providers.
 * @intent Let each component declare valid model ids (object keys under providers.models)
 */

import * as path from 'path';
import * as fs from 'fs-extra';
import { validateThonnasAi } from './thonnas-ai-validator';

// @intent Collect model ids from providers.models; undefined if absent or empty object
export function getThonnasAiModelAllowlist(data: unknown): string[] | undefined {
  if (!data || typeof data !== 'object' || data === null) {
    return undefined;
  }
  const providers = (data as { providers?: unknown }).providers;
  if (!providers || typeof providers !== 'object' || Array.isArray(providers)) {
    return undefined;
  }
  const modelsObj = (providers as { models?: unknown }).models;
  if (!modelsObj || typeof modelsObj !== 'object' || Array.isArray(modelsObj)) {
    return undefined;
  }
  const keys = Object.keys(modelsObj).filter((k) => k.trim().length > 0);
  if (keys.length === 0) {
    return undefined;
  }
  return keys;
}

/**
 * If thonnas-ai.json defines a non-empty providers.models object, require an exact id match.
 * Missing file or missing/empty catalog skips validation (backward compatible).
 */
// @intent Validate preference model against component thonnas-ai.json before require()
export async function assertCliModelAllowedForComponent(
  componentPath: string,
  model: string,
): Promise<void> {
  const aiPath = path.join(componentPath, 'thonnas-ai.json');
  if (!(await fs.pathExists(aiPath))) {
    return;
  }

  let raw: unknown;
  try {
    raw = await fs.readJson(aiPath);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(`Invalid thonnas-ai.json at ${aiPath}: ${msg}`);
  }

  const schemaResult = await validateThonnasAi(raw);
  if (!schemaResult.valid) {
    const lines = schemaResult.errors?.length ? schemaResult.errors.join('\n') : 'unknown error';
    throw new Error(`thonnas-ai.json at ${aiPath} failed schema validation:\n${lines}`);
  }

  const allowed = getThonnasAiModelAllowlist(raw);
  if (!allowed) {
    return;
  }

  if (!allowed.includes(model)) {
    const sample = allowed.slice(0, 12).map((m) => JSON.stringify(m)).join(', ');
    const more = allowed.length > 12 ? `, … (${allowed.length} total)` : '';
    throw new Error(
      `Model ${JSON.stringify(model)} is not listed under providers.models in thonnas-ai.json for this component. ` +
        `Valid model ids: ${sample}${more}. Update project/preferences/thonnas-cli.json or add the model under providers.models in ${aiPath}.`,
    );
  }
}

