/**
 * Coverage configuration (`thonnas-coverage.json` at the project root, optional) for `thonnas journeys coverage`
 * (FEAT-015 US-4, AC-4.4 / AC-4.6 / AC-4.7). Command-line flags always win over the file.
 *
 * @usecase JourneyCoverage@1.0.0
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { z } from 'zod';
import { ThonnasError } from '../errors';

/** Exit code for a threshold breach or baseline regression (1/2/3/124 are taken by other commands; design A6 revised). */
export const COVERAGE_BREACH_EXIT_CODE = 10;
/** Exit code for a tool error (bad config, bad baseline, invalid journeys file, bad option value). */
export const COVERAGE_TOOL_ERROR_EXIT_CODE = 11;

export const DEFAULT_BASELINE_PATH = 'project/journeys-coverage.baseline.json';
export const DEFAULT_CONFIG_FILE = 'thonnas-coverage.json';

const pct = z.number().min(0).max(100);

const thresholdSchema = z
  .object({
    use_case_pct: pct.optional(),
    journey_pct: pct.optional(),
  })
  .strict();

export const coverageConfigSchema = z
  .object({
    /** Directory names (`generated`), file suffixes (entries starting with `.` or `_`, e.g. `.d.ts`, `_test.go`) and
     * path globs (entries containing `*` or `/`, matched against the path relative to the PROJECT ROOT, `*` = any run of
     * characters). A directory whose name starts with `_` or `.` must therefore be written as a glob containing a slash (see docs/journeys-coverage.md). */
    exclude: z.array(z.string().min(1)).optional(),
    thresholds: z
      .object({
        use_case_pct: pct.optional(),
        journey_pct: pct.optional(),
        per_unit: z.record(z.string().min(1), thresholdSchema).optional(),
      })
      .strict()
      .optional(),
    /** Baseline file path (relative to the project root) used by --baseline / --write-baseline. */
    baseline: z.string().min(1).optional(),
  })
  .strict();

export type CoverageConfig = z.infer<typeof coverageConfigSchema>;

export interface ResolvedExcludes {
  dirs: string[];
  suffixes: string[];
  globs: string[];
}

/** Default exclusions (design A4/A5 and review R-3.7a): generated and build output, declaration files, Go/Dart tests. */
export const DEFAULT_EXCLUDES: ResolvedExcludes = {
  dirs: ['generated', 'build', 'out', 'coverage', 'test-workspace', 'vendor'],
  suffixes: ['.d.ts', '_test.go', '_test.dart'],
  globs: [],
};

// @intent Classify raw `exclude` entries into directory names, suffixes and globs (see the schema doc comment)
export function resolveExcludes(entries: string[] | undefined): ResolvedExcludes {
  const out: ResolvedExcludes = { dirs: [...DEFAULT_EXCLUDES.dirs], suffixes: [...DEFAULT_EXCLUDES.suffixes], globs: [] };
  for (const entry of entries ?? []) {
    if (entry.includes('*') || entry.includes('/')) out.globs.push(entry);
    else if (entry.startsWith('.') || entry.startsWith('_')) out.suffixes.push(entry);
    else out.dirs.push(entry);
  }
  return out;
}

// @intent Load and validate the optional config file; absent file = empty config; any problem is a tool error (exit 11)
export async function loadCoverageConfig(projectRoot: string, explicitPath?: string): Promise<CoverageConfig> {
  const file = explicitPath ? path.resolve(explicitPath) : path.join(projectRoot, DEFAULT_CONFIG_FILE);
  if (!(await fs.pathExists(file))) {
    if (explicitPath) throw new ThonnasError(`Coverage config not found: ${file}`, COVERAGE_TOOL_ERROR_EXIT_CODE);
    return {};
  }
  let raw: unknown;
  try {
    raw = await fs.readJson(file);
  } catch (error) {
    throw new ThonnasError(`Invalid JSON in ${file}: ${(error as Error).message}`, COVERAGE_TOOL_ERROR_EXIT_CODE);
  }
  const parsed = coverageConfigSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
    throw new ThonnasError(`Invalid coverage config ${file}: ${issues}`, COVERAGE_TOOL_ERROR_EXIT_CODE);
  }
  return parsed.data;
}

export interface CoverageFlagOverrides {
  thresholdUseCase?: number;
  thresholdJourney?: number;
  baseline?: string;
}

export interface EffectiveThresholds {
  use_case_pct?: number;
  journey_pct?: number;
  per_unit: Record<string, { use_case_pct?: number; journey_pct?: number }>;
}

// @intent Merge config thresholds with flag overrides (flags win)
export function effectiveThresholds(config: CoverageConfig, flags: CoverageFlagOverrides): EffectiveThresholds {
  return {
    use_case_pct: flags.thresholdUseCase ?? config.thresholds?.use_case_pct,
    journey_pct: flags.thresholdJourney ?? config.thresholds?.journey_pct,
    per_unit: config.thresholds?.per_unit ?? {},
  };
}

// @intent Parse a CLI percentage option; anything outside 0-100 is a tool error (exit 11)
export function parsePercentOption(name: string, value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!/^\s*\d+(\.\d+)?\s*$/.test(value) || !Number.isFinite(n) || n < 0 || n > 100) {
    throw new ThonnasError(`${name} must be a number between 0 and 100 (got "${value}")`, COVERAGE_TOOL_ERROR_EXIT_CODE);
  }
  return n;
}

