import { spawn } from 'node:child_process';
import path from 'node:path';
import { mergeThonnasScriptChildEnv } from '../../lib/thonnas-script-env';
import { ComponentRegistry, ComponentPackageMetadata } from '../discovery/component-registry';
import { getInfraFilePaths } from '../discovery/metadata-loader';
import { validateAllInfraFiles } from '../lib/validator';

export interface InfraDerivationOptions {
  rootDir: string;
  environments: string[];
  /** Explicit infra component key to use (overrides auto-selection) */
  infraKey?: string;
  /** Env used for derivation (e.g. beta); derivation scripts use THONNAS_ENV so exports get correct hostnames */
  resolveEnv?: string;
  /** Root domain for derivation (e.g. thonnas-mvp.parfiamlabs.com); scripts use THONNAS_ROOT_DOMAIN / THONNAS_LOCAL_ROOT */
  rootDomain?: string;
  /** Git ref for templates; passed as THONNAS_GIT_TAG when set */
  gitTag?: string;
  /** Deploy namespace slug; passed as THONNAS_DEPLOY_SLUG when set */
  deploySlug?: string;
}

export interface InfraDerivationResult {
  infraKey: string;
  directory: string;
  success: boolean;
  output?: string;
  error?: string;
}

/**
 * Run infra derivations before config resolution.
 * 
 * This executes the infra component's derivation script (e.g., generate:endpoints)
 * which processes thonnas-infra.json files and outputs thonnas-config.generated.json.
 * 
 * @intent Ensure infra-derived exports exist before resolving imports/exports.
 */
export const runInfraDerivations = async (
  options: InfraDerivationOptions,
): Promise<InfraDerivationResult[]> => {
  const registry = await ComponentRegistry.load(options.rootDir);
  const infraComponents = selectInfraComponents(registry, options);

  if (infraComponents.length === 0) {
    console.warn('No infra components with infra_derivation found. Skipping derivation phase.');
    return [];
  }

  // @intent Validate all thonnas-infra.json files against schema before running derivations
  const infraFilePaths = await getInfraFilePaths(registry);
  if (infraFilePaths.length > 0) {
    await validateAllInfraFiles(infraFilePaths, { baseDir: options.rootDir });
  }

  const results: InfraDerivationResult[] = [];

  for (const infra of infraComponents) {
    const derivationConfig = infra.infraDerivation;
    if (!derivationConfig?.command) {
      console.warn(
        `Infra component "${infra.key}" has no infra_derivation.command configured. Skipping.`,
      );
      continue;
    }

    console.log(`Running infra derivations for "${infra.key}"...`);
    
    const result = await executeDerivationCommand(infra, derivationConfig.command, options);
    results.push(result);

    if (!result.success) {
      const hint =
        'If the error mentions a type or shape (e.g. ".map is not a function"), check that all thonnas-infra.json files match the schema (e.g. endpoints must be arrays where required).';
      throw new Error(
        `Infra derivation failed for "${infra.key}": ${result.error ?? 'Unknown error'}\n${hint}`,
      );
    }

    console.log(`✓ Infra derivations complete for "${infra.key}"`);
  }

  return results;
};

/**
 * Select infra components for derivation.
 *
 * @intent Use explicit --infra override or run all infra components that have infra_derivation.
 */
const selectInfraComponents = (
  registry: ComponentRegistry,
  options: InfraDerivationOptions,
): ComponentPackageMetadata[] => {
  const infraEntries = registry.findByType('infra');

  const resolveEnv = options.resolveEnv ?? options.environments[0];

  if (options.infraKey) {
    const explicit = infraEntries.find((entry) => entry.key === options.infraKey);
    if (!explicit) {
      throw new Error(
        `Infra component "${options.infraKey}" not found. ` +
          `Available: ${infraEntries.map((e) => e.key).join(', ')}`,
      );
    }
    return [explicit];
  }

  const seen = new Set<string>();
  return infraEntries.filter((entry) => {
    if (seen.has(entry.key)) return false;
    seen.add(entry.key);
    if (resolveEnv && entry.envScopes?.length && !entry.envScopes.includes(resolveEnv)) {
      return false;
    }
    return true;
  });
};

/**
 * Which local-instance mode the derivation script's environment gets. Local development environments read the
 * checkout's allocated ports (never register or allocate), so a derived URL can carry the checkout's own proxy port;
 * every other environment stays checkout-independent so deployed naming and values never depend on which checkout ran.
 *
 * @usecase LocalInstanceIsolation
 */
// @intent Let local URLs follow the allocated reverse proxy port without touching deployed environments
export const derivationInstanceMode = (env: string | undefined): 'read' | 'none' =>
  env === 'development' || env === 'local' ? 'read' : 'none';

/**
 * Execute the derivation command.
 * 
 * @intent Run infra's derivation command (npm, yarn, python, etc.) and capture output.
 */
const executeDerivationCommand = async (
  infra: ComponentPackageMetadata,
  command: string,
  options: InfraDerivationOptions,
): Promise<InfraDerivationResult> => {
  const cwd = infra.directory;
  const resolveEnv = options.resolveEnv ?? options.environments[0];
  const baseEnv = await mergeThonnasScriptChildEnv(options.rootDir, {
    configEnv: resolveEnv,
    instance: derivationInstanceMode(resolveEnv),
  });

  return new Promise((resolve) => {
    // Set environment variables for the command so derivation scripts produce env-specific values (e.g. API_GROWTHBOOK_API_HOST)
    const env = {
      ...baseEnv,
      THONNAS_ROOT: options.rootDir,
      THONNAS_PROJECT_ROOT: options.rootDir,
      THONNAS_ENVIRONMENTS: options.environments.join(','),
      THONNAS_ENV: resolveEnv,
      ...(options.rootDomain != null && options.rootDomain !== ''
        ? {
            THONNAS_ROOT_DOMAIN: options.rootDomain,
            THONNAS_LOCAL_ROOT: options.rootDomain,
          }
        : {}),
      ...(options.gitTag ? { THONNAS_GIT_TAG: options.gitTag } : {}),
      ...(options.deploySlug ? { THONNAS_DEPLOY_SLUG: options.deploySlug } : {}),
    };

    // Execute the full command via shell
    // This allows any command: npm, yarn, pnpm, python, bash, etc.
    const child = spawn(command, {
      cwd,
      env,
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';

    child.stdout?.on('data', (data) => {
      stdout += data.toString();
    });

    child.stderr?.on('data', (data) => {
      stderr += data.toString();
    });

    child.on('close', (code) => {
      if (code === 0) {
        resolve({
          infraKey: infra.key,
          directory: cwd,
          success: true,
          output: stdout,
        });
      } else {
        resolve({
          infraKey: infra.key,
          directory: cwd,
          success: false,
          output: stdout,
          error: stderr || `Process exited with code ${code}`,
        });
      }
    });

    child.on('error', (err) => {
      resolve({
        infraKey: infra.key,
        directory: cwd,
        success: false,
        error: err.message,
      });
    });
  });
};


