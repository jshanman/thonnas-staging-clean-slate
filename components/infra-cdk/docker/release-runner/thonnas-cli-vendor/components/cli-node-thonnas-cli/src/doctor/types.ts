/**
 * Thonnas Doctor - Type Definitions
 * 
 * Core types for the doctor command's generic coordinator pattern.
 * All check definitions come from component/module thonnas-package.json files.
 */

// Import shared types
import type { DiscoveredItem } from '../lib/discovery';
import type { GlobalDoctorReport } from '../lib/ai-sync/global-doctor';
import type {
  ThonnasPackage,
  DoctorConfig,
  DoctorEngineRequirement,
  DoctorEnvRequirement,
  DoctorServiceRequirement,
} from '../lib/types';

// Re-export shared types with doctor-specific aliases for backward compatibility
export type { DiscoveredItem, ThonnasPackage, DoctorConfig };
export type ExtendedEngineRequirement = DoctorEngineRequirement;
export type EnvRequirement = DoctorEnvRequirement;
export type ServiceRequirement = DoctorServiceRequirement;

// ============================================================================
// Aggregated Requirement Types
// ============================================================================

/**
 * Aggregated requirement after merging from all components/modules
 */
export interface AggregatedRequirement {
  /** Check type */
  type: 'engine' | 'service' | 'env';
  /** Check name (engine name, service name, or env var name) */
  name: string;
  /** For engines: aggregated version requirement (highest wins) */
  version?: string;
  /** For engines: command to get version */
  versionCmd?: string;
  /** For services: check command */
  checkCmd?: string;
  /** For env: expected value */
  expectedValue?: string;
  /** Platform filter (if all sources agree) */
  platform?: string;
  /** Is this check optional? */
  optional: boolean;
  /** Fix message (from first source that defines it) */
  fix?: string;
  /** Components/modules that require this */
  requiredBy: string[];
}

// ============================================================================
// Check Result Types
// ============================================================================

/**
 * Result status for a single check
 */
export type CheckStatus = 'pass' | 'fail' | 'warning' | 'skip';

/**
 * Result of running a single check
 */
export interface CheckResult {
  /** Check type */
  type: 'engine' | 'service' | 'env';
  /** Check name */
  name: string;
  /** Result status */
  status: CheckStatus;
  /** For engines: current installed version */
  current?: string;
  /** For engines: required version */
  required?: string;
  /** Components/modules requiring this */
  requiredBy: string[];
  /** Error or warning message */
  message?: string;
  /** Fix suggestion */
  fix?: string;
  /** Execution time in ms */
  durationMs: number;
}

/**
 * Overall doctor result
 */
export interface DoctorResult {
  /** ISO timestamp */
  timestamp: string;
  /** Doctor output schema version */
  version: '1.0.0';
  /** Summary counts */
  summary: {
    passed: number;
    failed: number;
    warnings: number;
    skipped: number;
    status: 'pass' | 'fail';
  };
  /** Keywords that were excluded */
  excluded: string[];
  /** All check results */
  checks: CheckResult[];
  /** Machine-wide libs and their outputs (FEAT-017); absent when there is nothing global or the run is scoped. */
  global?: GlobalDoctorReport;
}

// ============================================================================
// CLI Options Types
// ============================================================================

/**
 * Options for the doctor command
 */
export interface DoctorOptions {
  /** Root path of the project */
  rootPath: string;
  /** Keywords to exclude from checks */
  exclude: string[];
  /** Specific components to check (undefined = all) */
  components?: string[];
  /** Specific modules to check in component/module format (undefined = all) */
  modules?: string[];
  /** Attempt automatic fixes */
  fix: boolean;
  /** Allow interactive prompts */
  interactive: boolean;
  /** Verbose output */
  verbose: boolean;
  /** Max concurrent checks */
  concurrent: number;
  /** Render the machine-wide libs to detect out-of-date outputs (default true; `--no-global-check` turns it off) */
  globalCheck?: boolean;
}

// ============================================================================
// Parsed Requirements Types
// ============================================================================

/**
 * Parsed doctor requirements from a single thonnas-package.json
 */
export interface ParsedDoctorRequirements {
  /** Simple engines from root level */
  engines: Record<string, string>;
  /** Extended engines from thonnas.doctor.engines */
  extendedEngines: Record<string, ExtendedEngineRequirement>;
  /** Services from thonnas.doctor.services */
  services: Record<string, ServiceRequirement>;
  /** Env vars from thonnas.doctor.env */
  env: Record<string, EnvRequirement>;
  /** Fix commands from thonnas.doctor.fixes */
  fixes: Record<string, string>;
  /** Keywords for exclusion filtering */
  keywords: string[];
}

// ============================================================================
// Aggregation Options
// ============================================================================

/**
 * Options for requirement aggregation
 */
export interface AggregationOptions {
  /** Keywords to exclude */
  excludeKeywords: string[];
  /** Current platform */
  platform: Platform;
}

/**
 * Platform type
 */
export type Platform = 'darwin' | 'linux' | 'win32';

