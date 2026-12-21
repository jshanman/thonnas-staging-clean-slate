import type { RegenerateFilter, RegenerateFilterType, RegenerateOptions } from '../types';

// @intent Parse --regenerate CLI flags into structured filter options.
// Supports extensible filter syntax: type:value, all, help

// @intent Extensible list of valid filter types - add new types here
const VALID_FILTER_TYPES: RegenerateFilterType[] = ['all', 'type', 'component', 'key'];

// @intent Valid generator types for type: filter
const VALID_GENERATOR_TYPES = ['randomString', 'uuid', 'script'];

/**
 * Parse --regenerate CLI flags into RegenerateOptions.
 *
 * @param flags - Can be:
 *   - undefined: no --regenerate flag
 *   - true: --regenerate with no value (same as 'all')
 *   - string: single flag value like 'type:script' or 'all'
 *   - string[]: multiple flag values for OR logic
 *
 * @returns Parsed options with filter groups
 * @throws Error for invalid filter syntax with helpful message
 */
export function parseRegenerateFilters(
  flags: string | string[] | boolean | undefined,
): RegenerateOptions {
  if (!flags) return { filterGroups: [] };

  // Handle boolean (--regenerate with no value)
  if (flags === true) {
    return { filterGroups: [[{ filterType: 'all', value: '' }]] };
  }

  const flagArray = Array.isArray(flags) ? flags : [flags];
  const filterGroups: RegenerateFilter[][] = [];

  for (const flag of flagArray) {
    // Skip empty strings
    if (flag === '') {
      continue;
    }

    if (flag === 'all') {
      filterGroups.push([{ filterType: 'all', value: '' }]);
      continue;
    }

    // Special case: help
    if (flag === 'help') {
      return { filterGroups: [], isHelp: true };
    }

    const group: RegenerateFilter[] = [];
    const parts = flag.split(',');

    for (const part of parts) {
      const trimmedPart = part.trim();
      if (!trimmedPart) continue;

      const colonIndex = trimmedPart.indexOf(':');
      if (colonIndex === -1) {
        if (trimmedPart === 'all') {
          group.push({ filterType: 'all', value: '' });
        } else {
          throw new Error(
            `Invalid regenerate filter: "${trimmedPart}". ` +
              `Expected format: "type:value" or "all". ` +
              `Run with "--regenerate help" for available filters.`,
          );
        }
        continue;
      }

      const filterType = trimmedPart.slice(0, colonIndex) as RegenerateFilterType;
      const value = trimmedPart.slice(colonIndex + 1);

      if (!VALID_FILTER_TYPES.includes(filterType)) {
        throw new Error(
          `Unknown regenerate filter type: "${filterType}". ` +
            `Valid types: ${VALID_FILTER_TYPES.join(', ')}. ` +
            `Run with "--regenerate help" for details.`,
        );
      }

      // Validate that value is not empty for filters that require it
      if (filterType !== 'all' && !value) {
        throw new Error(
          `Filter "${filterType}" requires a value. ` +
            `Example: "${filterType}:${filterType === 'type' ? 'script' : 'example'}".`,
        );
      }

      // Validate value for type: filter
      if (filterType === 'type' && !VALID_GENERATOR_TYPES.includes(value)) {
        throw new Error(
          `Unknown generator type: "${value}". ` +
            `Valid types: ${VALID_GENERATOR_TYPES.join(', ')}.`,
        );
      }

      group.push({ filterType, value });
    }

    if (group.length > 0) {
      filterGroups.push(group);
    }
  }

  return { filterGroups };
}

/**
 * Generate help text for --regenerate filters.
 * @returns Formatted help string for CLI output
 */
export function formatFilterHelp(): string {
  return `
Available regenerate filters:
  all              Regenerate all generated config values
  type:<name>      Filter by generator type: ${VALID_GENERATOR_TYPES.join(', ')}
  component:<key>  Filter by component key
  key:<pattern>    Filter by export name, supports * wildcard

Combine filters:
  Single flag with comma = AND logic:
    --regenerate type:script,component:api-growthbook
    → Regenerates scripts in api-growthbook only

  Multiple flags = OR logic:
    --regenerate type:script --regenerate component:cache-redis
    → Regenerates all scripts OR all values in cache-redis

Examples:
  --regenerate                    Regenerate all generated values
  --regenerate type:script        Regenerate only script-based values
  --regenerate type:randomString  Regenerate only random string values
  --regenerate key:GROWTHBOOK_*   Regenerate all GROWTHBOOK_* keys

Note: Secrets are stored only in the secret provider. Generated config values
      are cached in project/config.json. The type:randomString filter only
      affects config values, not secrets.
`.trim();
}

/**
 * Get the list of valid generator types for type: filter.
 * Useful for CLI autocomplete or validation feedback.
 */
export function getValidGeneratorTypes(): readonly string[] {
  return VALID_GENERATOR_TYPES;
}

/**
 * Get the list of valid filter types.
 * Useful for CLI autocomplete or validation feedback.
 */
export function getValidFilterTypes(): readonly RegenerateFilterType[] {
  return VALID_FILTER_TYPES;
}

