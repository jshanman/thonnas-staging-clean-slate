/**
 * Package Parser - Parse and validate thonnas-package.json files
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import Ajv from 'ajv';
import {
  ThonnasPackage,
  PackageType,
  ComponentType,
  LifecycleStage,
  DataMigrationStrategy,
  BreakingChangesPolicy,
  UseCaseDefinition,
  RequiresStrategyEntry,
  NormalizedStrategyRequirement,
} from './types';
import { Logger } from './logger';
import { isInfraProviderStrategy } from './is-infra-provider-strategy';

/**
 * Error thrown when package parsing or validation fails
 */
export class PackageParseError extends Error {
  constructor(message: string, public readonly filePath?: string) {
    super(message);
    this.name = 'PackageParseError';
  }
}

/**
 * Expand `requires_strategies` shorthand strings into `{purpose, strategy}` objects.
 * A bare string's purpose defaults to the strategy name itself.
 */
export function normalizeRequiresStrategies(
  raw: RequiresStrategyEntry[] | undefined,
): NormalizedStrategyRequirement[] {
  return (raw ?? []).map((entry) =>
    typeof entry === 'string' ? { purpose: entry, strategy: entry } : entry,
  );
}

/**
 * JSON Schema for thonnas-package.json validation (non-strict, allows any properties)
 */
const thonnasPackageSchema = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    version: { type: 'string' },
    thonnas: {
      type: 'object',
      properties: {
        package_type: { type: 'string', enum: ['project', 'component', 'module', 'lib'] },
        component_type: { type: 'string' },
        key: { type: 'string' },
        lib_type: { type: 'string' },
        exported_assets: {
          type: 'object',
          additionalProperties: true,
          properties: {
            rulesync: { type: 'array', items: { type: 'string' } },
            templates: { type: 'array', items: { type: 'string' } },
            docs: { type: 'array', items: { type: 'string' } },
          },
        },
        // Host AI provider declaration (lib_type: "ai-provider"). Keep in sync
        // with src/config/schemas/thonnas-package.schema.json and the types in
        // src/lib/ai-provider-host/manifest-types.ts.
        ai_provider: {
          type: 'object',
          properties: {
            display_name: { type: 'string' },
            default_model: { type: 'string' },
            rules_format: {
              type: 'string',
              enum: ['cursor', 'agentsmd', 'claudemd', 'prompt-prefix'],
            },
            runtime_entry: { type: 'string' },
            init_hook: { type: 'string' },
            verify_hook: { type: 'string' },
            availability: {
              type: 'object',
              properties: { entry: { type: 'string' } },
            },
            inputs: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  env_alias: { type: 'string' },
                  secret: { type: 'boolean' },
                  prompt: { type: 'string' },
                  validation: { type: 'string' },
                  default: { type: 'string' },
                  required: { type: 'boolean' },
                },
                required: ['name', 'secret', 'prompt'],
              },
            },
            prerequisite: {
              type: 'object',
              properties: {
                kind: { type: 'string', enum: ['path_command', 'http_service'] },
                command: { type: 'string' },
                service_url: { type: 'string' },
                service_url_env: { type: 'string' },
                auto_install: { type: 'boolean' },
                docs_url: { type: 'string' },
                setup_instructions: { type: 'array', items: { type: 'string' } },
                install: { type: 'object' },
              },
              required: ['kind', 'auto_install', 'docs_url', 'setup_instructions'],
            },
          },
          required: ['default_model', 'rules_format', 'runtime_entry'],
        },
        use_cases: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              version: { type: 'string' },
              uuid: { type: 'string' },
              actions: { type: 'array', items: { type: 'string' } },
            },
            required: ['name', 'version', 'uuid', 'actions'],
          },
        },
        implements_strategies: {
          type: 'array',
          items: { type: 'string' },
        },
        requires_strategies: {
          type: 'array',
          items: {
            oneOf: [
              { type: 'string' },
              {
                type: 'object',
                properties: {
                  purpose: { type: 'string' },
                  strategy: { type: 'string' },
                },
                required: ['purpose', 'strategy'],
              },
            ],
          },
        },
        dependencies: {
          type: 'object',
          patternProperties: {
            '.*': { type: 'string' },
          },
        },
        'dependencies-one-of': {
          type: 'object',
          patternProperties: {
            '.*': {
              type: 'array',
              items: { type: 'string' },
            },
          },
        },
        install_path: { type: 'string' },
        patches: {
          type: 'object',
          patternProperties: {
            '.*': { type: 'string' },
          },
        },
        infra_provider: {
          type: 'object',
          properties: {
            key: { type: 'string' },
            plan: { type: 'string' },
            apply: { type: 'string' },
            destroy: { type: 'string' },
            identityAssume: { type: 'string' },
            release: { type: 'string' },
            rollback: { type: 'string' },
            history: { type: 'string' },
            beaconProvision: { type: 'string' },
            beaconTrigger: { type: 'string' },
            beaconDeprovision: { type: 'string' },
          },
          required: ['plan', 'apply', 'destroy'],
        },
        beacon: {
          oneOf: [
            { type: 'string', enum: ['not-applicable'] },
            {
              type: 'object',
              properties: { handler: { type: 'string', minLength: 1 } },
              required: ['handler'],
              additionalProperties: false,
            },
          ],
        },
        secrets_provider: {
          // @intent A component may contribute more than one secrets_provider (e.g. a plain
          // name-based store plus a managed-connection-aware one at a different priority).
          oneOf: [
            {
              type: 'object',
              properties: {
                id: { type: 'string' },
                module: { type: 'string' },
                export: { type: 'string' },
                priority: { type: 'number' },
              },
              required: ['id', 'module', 'export', 'priority'],
            },
            {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  module: { type: 'string' },
                  export: { type: 'string' },
                  priority: { type: 'number' },
                },
                required: ['id', 'module', 'export', 'priority'],
              },
            },
          ],
        },
        ai_patch_merge_verify: { type: 'string', minLength: 1 },
      },
      required: ['package_type'],
    },
    dependencies: {
      type: 'object',
      patternProperties: {
        '.*': { type: 'string' },
      },
    },
    devDependencies: {
      type: 'object',
      patternProperties: {
        '.*': { type: 'string' },
      },
    },
  },
  required: ['name', 'version', 'thonnas'],
  additionalProperties: true, // Allow extra npm fields
};

/**
 * Package Parser - Parses and validates thonnas-package.json files
 */
export class PackageParser {
  private static ajv = new Ajv({ allErrors: true });
  private static validate = PackageParser.ajv.compile(thonnasPackageSchema);

  /**
   * Parse a thonnas-package.json file
   * @param filePath Path to the thonnas-package.json file
   * @returns Parsed and validated ThonnasPackage object
   * @throws PackageParseError if file doesn't exist, JSON is invalid, or validation fails
   */
  // @intent Parse thonnas-package.json with optional strict mode; lenient skips business rule validation
  static async parseThonnasPackage(filePath: string, options?: { strict?: boolean }): Promise<ThonnasPackage> {
    const strict = options?.strict ?? true;
    Logger.debug(`Parsing package file: ${filePath}`);

    // Check if file exists
    if (!(await fs.pathExists(filePath))) {
      throw new PackageParseError(`Package file not found: ${filePath}`, filePath);
    }

    // Read and parse JSON
    let packageJson: any;
    try {
      const content = await fs.readFile(filePath, 'utf-8');
      packageJson = JSON.parse(content);
    } catch (error) {
      throw new PackageParseError(
        `Failed to parse JSON: ${(error as Error).message}`,
        filePath
      );
    }

    // Validate against schema
    const valid = PackageParser.validate(packageJson);
    if (!valid) {
      const errors = PackageParser.validate.errors || [];
      const errorMessages = errors.map((err) => {
        const field = err.instancePath || err.schemaPath;
        return `${field}: ${err.message}`;
      });
      throw new PackageParseError(
        `Package validation failed:\n${errorMessages.join('\n')}`,
        filePath
      );
    }

    // Additional business rule validation (skipped in lenient mode)
    if (strict) {
      PackageParser.validatePackageRules(packageJson, filePath);
    }

    Logger.debug(`Successfully parsed package: ${packageJson.name}@${packageJson.version}`);
    return packageJson as ThonnasPackage;
  }

  /**
   * Parse a thonnas-package.json file synchronously
   * @param filePath Path to the thonnas-package.json file
   * @returns Parsed and validated ThonnasPackage object
   * @throws PackageParseError if file doesn't exist, JSON is invalid, or validation fails
   */
  static parseThonnasPackageSync(filePath: string): ThonnasPackage {
    Logger.debug(`Parsing package file (sync): ${filePath}`);

    // Check if file exists
    if (!fs.pathExistsSync(filePath)) {
      throw new PackageParseError(`Package file not found: ${filePath}`, filePath);
    }

    // Read and parse JSON
    let packageJson: any;
    try {
      const content = fs.readFileSync(filePath, 'utf-8');
      packageJson = JSON.parse(content);
    } catch (error) {
      throw new PackageParseError(
        `Failed to parse JSON: ${(error as Error).message}`,
        filePath
      );
    }

    // Validate against schema
    const valid = PackageParser.validate(packageJson);
    if (!valid) {
      const errors = PackageParser.validate.errors || [];
      const errorMessages = errors.map((err) => {
        const field = err.instancePath || err.schemaPath;
        return `${field}: ${err.message}`;
      });
      throw new PackageParseError(
        `Package validation failed:\n${errorMessages.join('\n')}`,
        filePath
      );
    }

    // Additional validation rules
    PackageParser.validatePackageRules(packageJson, filePath);

    Logger.debug(`Successfully parsed package: ${packageJson.name}@${packageJson.version}`);
    return packageJson as ThonnasPackage;
  }

  /**
   * Additional validation rules beyond JSON schema
   * @param pkg Package object to validate
   * @param filePath Path to the package file (for error messages)
   * @throws PackageParseError if validation fails
   */
  private static validatePackageRules(pkg: any, filePath: string): void {
    // use_cases is optional on both module and component packages.
    // A use case spec will be designed separately in the future.

    // @intent Require infra_provider only for two-segment infra.{tool} ids
    const strategies: string[] = pkg.thonnas.implements_strategies ?? [];
    const hasInfraProvider = strategies.some((strategy) => isInfraProviderStrategy(strategy));
    if (hasInfraProvider) {
      const provider = pkg.thonnas.infra_provider;
      if (!provider) {
        throw new PackageParseError(
          'Components implementing infra.* strategies must declare thonnas.infra_provider',
          filePath,
        );
      }
      for (const phase of ['plan', 'apply', 'destroy']) {
        if (!provider[phase]) {
          throw new PackageParseError(
            `Infra provider missing required command for "${phase}"`,
            filePath,
          );
        }
      }
    }

    // Rule 4: Validate version format (semantic versioning)
    if (!PackageParser.isValidSemver(pkg.version)) {
      throw new PackageParseError(
        `Invalid version format: ${pkg.version} (must be semantic version like 1.0.0)`,
        filePath
      );
    }

    // Rule 5: Validate package name format
    if (!PackageParser.isValidPackageName(pkg.name)) {
      throw new PackageParseError(
        `Invalid package name: ${pkg.name} (must start with @ and contain only alphanumeric, -, /, _)`,
        filePath
      );
    }

    // Rule 6: Validate use case UUIDs if present
    if (pkg.thonnas.use_cases) {
      for (const useCase of pkg.thonnas.use_cases) {
        if (!PackageParser.isValidUUID(useCase.uuid)) {
          throw new PackageParseError(
            `Invalid UUID for use case ${useCase.name}: ${useCase.uuid}`,
            filePath
          );
        }
      }
    }

    // Rule 7: A repeated requires_strategies strategy must have distinct explicit purposes.
    // Without this, two independent needs (e.g. a hot vs. archive document-db connection)
    // would silently collide into a single resolution slot.
    const requirements = normalizeRequiresStrategies(pkg.thonnas.requires_strategies);
    const seenByStrategy = new Map<string, Set<string>>();
    for (const { strategy, purpose } of requirements) {
      const purposes = seenByStrategy.get(strategy) ?? new Set<string>();
      if (purposes.has(purpose)) {
        throw new PackageParseError(
          `requires_strategies has strategy "${strategy}" more than once with the same (or default) ` +
            `purpose "${purpose}" — give each repeated need a distinct explicit "purpose"`,
          filePath,
        );
      }
      purposes.add(purpose);
      seenByStrategy.set(strategy, purposes);
    }
  }

  /**
   * Check if a string is a valid semantic version
   * @param version Version string to check
   * @returns true if valid semver
   */
  private static isValidSemver(version: string): boolean {
    // Basic semver regex: major.minor.patch with optional pre-release and build metadata
    const semverRegex = /^\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?(\+[a-zA-Z0-9.-]+)?$/;
    return semverRegex.test(version);
  }

  /**
   * Check if a string is a valid package name
   * @param name Package name to check
   * @returns true if valid package name
   */
  private static isValidPackageName(name: string): boolean {
    // Package names must start with @ and contain only alphanumeric, -, /, _
    const packageNameRegex = /^@[a-zA-Z0-9-_]+\/[a-zA-Z0-9-_]+$/;
    return packageNameRegex.test(name);
  }

  /**
   * Check if a string is a valid UUID
   * @param uuid UUID string to check
   * @returns true if valid UUID
   */
  private static isValidUUID(uuid: string): boolean {
    // UUID format: uc-xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
    const uuidRegex = /^uc-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
    return uuidRegex.test(uuid);
  }

  /**
   * Find thonnas-package.json in a directory
   * @param directory Directory to search in
   * @returns Path to thonnas-package.json if found, null otherwise
   */
  static async findPackageJson(directory: string): Promise<string | null> {
    const packagePath = path.join(directory, 'thonnas-package.json');
    if (await fs.pathExists(packagePath)) {
      return packagePath;
    }
    return null;
  }

  /**
   * Find thonnas-package.json in a directory (synchronous)
   * @param directory Directory to search in
   * @returns Path to thonnas-package.json if found, null otherwise
   */
  static findPackageJsonSync(directory: string): string | null {
    const packagePath = path.join(directory, 'thonnas-package.json');
    if (fs.pathExistsSync(packagePath)) {
      return packagePath;
    }
    return null;
  }
}


