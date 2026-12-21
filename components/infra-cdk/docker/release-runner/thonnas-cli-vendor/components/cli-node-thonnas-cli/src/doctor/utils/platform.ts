/**
 * Platform Filtering Utilities for Doctor
 * 
 * Provides platform filter matching for doctor checks.
 * Uses Environment class for basic platform detection.
 */

import { Platform } from '../types';
import { Environment } from '../../lib/environment';

/**
 * Get the current platform
 * 
 * Re-exports Environment.getPlatform() with doctor's Platform type.
 */
export function getCurrentPlatform(): Platform {
  return Environment.getPlatform() as Platform;
}

/**
 * Check if a requirement's platform filter matches the current platform
 * 
 * @param filter - Platform filter string or undefined
 * @param current - Current platform
 * @returns true if the requirement should run on this platform
 * 
 * @example
 * matchesPlatform('darwin', 'darwin')  // true
 * matchesPlatform('darwin', 'win32')   // false
 * matchesPlatform('!darwin', 'win32')  // true
 * matchesPlatform('!darwin', 'darwin') // false
 * matchesPlatform(undefined, 'win32')  // true (no filter = all platforms)
 */
export function matchesPlatform(filter: string | undefined, current: Platform): boolean {
  // No filter means all platforms
  if (!filter) {
    return true;
  }

  // Negation patterns (e.g., !darwin, !win32)
  if (filter.startsWith('!')) {
    const excluded = filter.slice(1) as Platform;
    return current !== excluded;
  }

  // Direct match
  return filter === current;
}

/**
 * Get a human-readable platform name
 */
export function getPlatformDisplayName(platform: Platform): string {
  switch (platform) {
    case 'darwin':
      return 'macOS';
    case 'linux':
      return 'Linux';
    case 'win32':
      return 'Windows';
    default:
      return platform;
  }
}

