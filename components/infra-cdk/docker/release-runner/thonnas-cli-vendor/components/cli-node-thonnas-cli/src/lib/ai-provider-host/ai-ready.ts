/**
 * Host AI Provider — AI-ready sentinel (`.thonnas/ai-ready.json`)
 *
 * Records that a project has a successfully bootstrapped host AI provider. Written
 * by `thonnas init` (Phase 4) and read by the opt-in preflight guard. Reads are
 * tolerant: a missing or malformed sentinel means "not ready" and never throws.
 *
 * The inline AJV schema is the runtime source of truth (mirrors
 * `src/config/schemas/thonnas-ai-ready.schema.json`, kept lockstep by tests),
 * following the Phase 1 capability/use-cases pattern.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import Ajv from 'ajv';
import { Logger } from '../logger';

export interface AiReadyState {
  /** Provider lib key (e.g. ai-provider-ollama). */
  provider: string;
  /** Installed provider lib version. */
  version: string;
  /** ISO timestamp when AI became ready. */
  ready_at: string;
}

// @intent Define runtime AJV schema for the ai-ready sentinel
export const THONNAS_AI_READY_SCHEMA = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  $id: 'https://thonnas.dev/schemas/thonnas-ai-ready.schema.json',
  title: 'Thonnas AI Ready Sentinel',
  type: 'object',
  required: ['provider', 'version', 'ready_at'],
  additionalProperties: true,
  properties: {
    provider: { type: 'string', minLength: 1 },
    version: { type: 'string', minLength: 1 },
    ready_at: { type: 'string', minLength: 1 },
  },
} as const;

const ajv = new Ajv({ allErrors: true });
const validateFn = ajv.compile(THONNAS_AI_READY_SCHEMA as Record<string, unknown>);

// @intent Resolve the sentinel path for a project root
export function aiReadySentinelPath(projectRoot: string): string {
  return path.join(projectRoot, '.thonnas', 'ai-ready.json');
}

// @intent Read + validate the sentinel; return null when absent/invalid (no throw)
export function readAiReady(projectRoot: string): AiReadyState | null {
  const sentinelPath = aiReadySentinelPath(projectRoot);
  if (!fs.pathExistsSync(sentinelPath)) {
    return null;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(sentinelPath, 'utf-8'));
    if (!validateFn(parsed)) {
      Logger.debug(`ai-ready sentinel failed validation: ${sentinelPath}`);
      return null;
    }
    return parsed as AiReadyState;
  } catch (error) {
    Logger.debug(`ai-ready sentinel unreadable: ${(error as Error).message}`);
    return null;
  }
}

// @intent True when a valid sentinel exists for the project root
export function isAiReady(projectRoot: string): boolean {
  return readAiReady(projectRoot) !== null;
}

// @intent Write the sentinel atomically under .thonnas/ (creates dir as needed)
export async function writeAiReady(
  projectRoot: string,
  state: AiReadyState,
): Promise<void> {
  const sentinelPath = aiReadySentinelPath(projectRoot);
  await fs.ensureDir(path.dirname(sentinelPath));
  await fs.writeJson(sentinelPath, state, { spaces: 2 });
  Logger.debug(`Wrote ai-ready sentinel: ${sentinelPath}`);
}

