/**
 * Strategy Mapping — read/write .thonnas/strategy-mapping.json
 *
 * Records ambiguous strategy->component resolutions (FEAT-011). `consumer`,
 * `resolvedTo`, and every entry in `candidates` are instance keys produced by
 * buildComponentInstanceKey — never a bare component-type name or folder path.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { StrategyMappingFile, StrategyMappingResolution } from './types';

const SCHEMA_VERSION = '1' as const;

function mappingPath(projectRoot: string): string {
  return path.join(projectRoot, '.thonnas', 'strategy-mapping.json');
}

function emptyMapping(): StrategyMappingFile {
  return { schemaVersion: SCHEMA_VERSION, resolutions: [] };
}

/**
 * Read .thonnas/strategy-mapping.json. Never throws on absence — an unresolved
 * project simply has no entries yet, which is a valid, common state.
 */
export async function readStrategyMapping(projectRoot: string): Promise<StrategyMappingFile> {
  const filePath = mappingPath(projectRoot);
  if (!(await fs.pathExists(filePath))) {
    return emptyMapping();
  }
  try {
    return await fs.readJSON(filePath);
  } catch {
    return emptyMapping();
  }
}

/** Write .thonnas/strategy-mapping.json, pretty-printed to match the rest of .thonnas/*.json. */
export async function writeStrategyMapping(
  projectRoot: string,
  file: StrategyMappingFile,
): Promise<void> {
  const filePath = mappingPath(projectRoot);
  await fs.ensureDir(path.dirname(filePath));
  await fs.writeJSON(filePath, file, { spaces: 2 });
}

/** Look up a resolution by (consumer instance key, purpose) — the actual uniqueness key. */
export function findResolution(
  file: StrategyMappingFile,
  consumer: string,
  purpose: string,
): StrategyMappingResolution | undefined {
  return file.resolutions.find((r) => r.consumer === consumer && r.purpose === purpose);
}

/** Insert or replace a resolution, keyed by (consumer, purpose). Returns a new file object. */
export function upsertResolution(
  file: StrategyMappingFile,
  resolution: StrategyMappingResolution,
): StrategyMappingFile {
  const withoutExisting = file.resolutions.filter(
    (r) => !(r.consumer === resolution.consumer && r.purpose === resolution.purpose),
  );
  return {
    schemaVersion: file.schemaVersion,
    resolutions: [...withoutExisting, resolution],
  };
}

