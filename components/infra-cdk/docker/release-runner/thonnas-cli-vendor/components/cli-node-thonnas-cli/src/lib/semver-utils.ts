/**
 * Semver Utilities
 * 
 * Shared utilities for version parsing, normalization, and comparison.
 * Uses the semver library for robust handling.
 */

import * as semver from 'semver';

/**
 * Extract a version string from command output
 * Matches common patterns: "v1.2.3", "1.2.3", "version 1.2.3", etc.
 * 
 * @param output - Command output string
 * @returns Extracted version string or null if not found
 * 
 * @example
 * extractVersion("Docker version 24.0.7, build afdd53b") // "24.0.7"
 * extractVersion("v18.17.0") // "18.17.0"
 * extractVersion("git version 2.42.0") // "2.42.0"
 */
export function extractVersion(output: string): string | null {
  // Match common version patterns
  // - v1.2.3
  // - 1.2.3
  // - version 1.2.3
  // - Version: 1.2.3
  // Also handles 2-part versions like 24.0
  const patterns = [
    /v?(\d+\.\d+\.\d+)/,           // Standard semver: 1.2.3 or v1.2.3
    /version\s+v?(\d+\.\d+\.\d+)/i, // "version 1.2.3"
    /v?(\d+\.\d+)(?:\.\d+)?/,       // 2-part version: 24.0
  ];

  for (const pattern of patterns) {
    const match = output.match(pattern);
    if (match) {
      return match[1];
    }
  }

  return null;
}

/**
 * Normalize a version string to valid semver (3 parts)
 * "24.0" becomes "24.0.0"
 * 
 * @param version - Version string to normalize
 * @returns Normalized 3-part version string
 */
export function normalizeVersion(version: string): string {
  // Use semver.coerce for robust normalization
  const coerced = semver.coerce(version);
  if (coerced) {
    return coerced.version;
  }
  
  // Fallback: manual normalization
  const parts = version.split('.');
  while (parts.length < 3) {
    parts.push('0');
  }
  return parts.slice(0, 3).join('.');
}

/**
 * Parse minimum version from a requirement string
 * Extracts the version number from patterns like ">=1.2.3"
 * 
 * @param requirement - Version requirement string (e.g., ">=18.0.0")
 * @returns The minimum version number (coerced to valid semver)
 */
export function parseMinVersion(requirement: string): string {
  // Handle various formats: >=1.2.3, >= 1.2.3, >1.2.3, 1.2.3
  const match = requirement.match(/>=?\s*v?(\d+(?:\.\d+)*)/);
  if (match) {
    return normalizeVersion(match[1]);
  }
  
  // If no operator, treat as exact version
  const exactMatch = requirement.match(/^v?(\d+(?:\.\d+)*)/);
  if (exactMatch) {
    return normalizeVersion(exactMatch[1]);
  }
  
  return requirement;
}

/**
 * Compare two version strings
 * 
 * @param a - First version
 * @param b - Second version
 * @returns -1 if a < b, 0 if a == b, 1 if a > b
 */
export function compareVersions(a: string, b: string): number {
  const aNorm = normalizeVersion(a);
  const bNorm = normalizeVersion(b);
  return semver.compare(aNorm, bNorm);
}

/**
 * Check if the current version satisfies the requirement
 * 
 * @param current - Current installed version
 * @param required - Required version (e.g., ">=18.0.0", "^1.0.0")
 * @returns true if current satisfies required
 */
export function satisfiesVersion(current: string, required: string): boolean {
  const currentNorm = normalizeVersion(current);
  
  // Try direct semver.satisfies first (handles ^, ~, etc.)
  if (semver.satisfies(currentNorm, required)) {
    return true;
  }
  
  // Fallback for simple >= comparison
  const minVersion = parseMinVersion(required);
  return semver.gte(currentNorm, minVersion);
}

/**
 * Get the higher of two version requirements
 * Used for aggregation when multiple sources require the same dependency
 * 
 * @param a - First version requirement
 * @param b - Second version requirement
 * @returns The requirement with the higher minimum version
 */
export function getHigherVersion(a: string, b: string): string {
  const aMin = parseMinVersion(a);
  const bMin = parseMinVersion(b);
  
  if (semver.gte(aMin, bMin)) {
    return a;
  }
  return b;
}

