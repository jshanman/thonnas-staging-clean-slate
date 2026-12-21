import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import path from 'node:path';
import type { GeneratorType } from '../types';
import { resolveThonnasProjectNameSync } from '../utils/project-config';

export interface GeneratedConfigStoreLike {
  get(componentKey: string, exportName: string, generatorType: GeneratorType): string | undefined;
  set(componentKey: string, exportName: string, value: string, generatorType: GeneratorType): void;
}

export interface GeneratorSpec {
  type: 'randomString' | 'uuid' | 'script';
  length?: number;
  /** For type: 'script' - path to script file relative to component directory */
  script?: string;
  /** For type: 'script' - arguments passed to the script via THONNAS_GENERATOR_ARGS env var as JSON */
  args?: Record<string, unknown>;
}

type GeneratorHandler = (spec: GeneratorSpec, context?: GeneratorContext) => string;

export interface GeneratorContext {
  /** Component directory for resolving relative script paths */
  componentDir?: string;
  /** Environment name */
  env?: string;
  /** Export/import name being generated */
  exportName?: string;
  /** Component key for snapshot storage */
  componentKey?: string;
  /** Project root directory (for THONNAS_PROJECT_ROOT) */
  projectRoot?: string;
  /** Root domain (for THONNAS_ROOT_DOMAIN) */
  rootDomain?: string;
  /** Git tag (for THONNAS_GIT_TAG) */
  infraGitTag?: string;
  /** Deploy namespace slug (for THONNAS_DEPLOY_SLUG) */
  deploySlug?: string;
}

// @intent Central registry for generator functions (random strings, UUIDs, custom scripts).
// Uses GeneratedConfigStore (project/config.json) for persistent caching of generated config.
// Secrets use in-memory cache only and are persisted to the secret provider.
export class GeneratorRegistry {
  private handlers = new Map<string, GeneratorHandler>();
  private inMemoryCache = new Map<string, string>();
  private generatedStore: GeneratedConfigStoreLike | null = null;

  constructor(generatedStore?: GeneratedConfigStoreLike) {
    this.generatedStore = generatedStore ?? null;
    this.register('randomString', (spec) => generateRandomString(spec.length ?? 32));
    this.register('uuid', () => crypto.randomUUID());
    this.register('script', (spec, context) => executeGeneratorScript(spec, context));
  }

  register(name: string, handler: GeneratorHandler): void {
    this.handlers.set(name, handler);
  }

  // @intent Generate or retrieve a cached value.
  // For CONFIG values: uses GeneratedConfigStore (project/config.json) for persistent caching
  // For SECRET values: uses in-memory cache only (secrets are never persisted to snapshot)
  generate(
    spec: GeneratorSpec,
    cacheKey: string,
    context?: GeneratorContext,
    options?: { isSecret?: boolean },
  ): string {
    const isSecret = options?.isSecret ?? false;
    const componentKey = context?.componentKey ?? cacheKey.split(':')[1] ?? 'unknown';
    const exportName = context?.exportName ?? cacheKey.split(':')[2] ?? 'unknown';
    const generatorType = spec.type as GeneratorType;

    // For secrets: only use in-memory cache (never persist to snapshot)
    if (isSecret) {
      const cached = this.inMemoryCache.get(cacheKey);
      if (cached) {
        return cached;
      }
      const value = this.executeGenerator(spec, context);
      this.inMemoryCache.set(cacheKey, value);
      return value;
    }

    // For configs: use GeneratedConfigStore (project/config.json) if available
    if (this.generatedStore) {
      const cached = this.generatedStore.get(componentKey, exportName, generatorType);
      if (cached !== undefined) {
        return cached;
      }
      const value = this.executeGenerator(spec, context);
      this.generatedStore.set(componentKey, exportName, value, generatorType);
      return value;
    }

    // Fallback: use in-memory cache when no store
    const cached = this.inMemoryCache.get(cacheKey);
    if (cached) {
      return cached;
    }
    const value = this.executeGenerator(spec, context);
    this.inMemoryCache.set(cacheKey, value);
    return value;
  }

  // @intent Execute the generator handler to produce a new value.
  private executeGenerator(spec: GeneratorSpec, context?: GeneratorContext): string {
    const handler = this.handlers.get(spec.type);
    if (!handler) {
      throw new Error(`Unknown generator type "${spec.type}".`);
    }
    return handler(spec, context);
  }

  setGeneratedStore(store: GeneratedConfigStoreLike): void {
    this.generatedStore = store;
  }
}

// @intent Produce a URL-safe random string of the desired length.
const generateRandomString = (length: number): string => {
  const bytes = crypto.randomBytes(length * 2);
  return bytes
    .toString('base64')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(0, length);
};

// @intent Execute a component-provided script to generate a value.
// Scripts should output the generated value to stdout (no trailing newline).
// Args are passed via THONNAS_GENERATOR_ARGS env var as JSON string.
const executeGeneratorScript = (spec: GeneratorSpec, context?: GeneratorContext): string => {
  if (!spec.script) {
    throw new Error('Generator type "script" requires a "script" path.');
  }
  if (!context?.componentDir) {
    throw new Error('Generator type "script" requires componentDir in context.');
  }

  const scriptPath = path.resolve(context.componentDir, spec.script);

  try {
    // @intent Inherit full parent process.env so generators see the same env as the CLI (EC2 user-data, CI, shell).
    // Then set Thonnas-specific vars; context overrides win over inherited env for project root / domain / git tag / deploy slug.
    const env: NodeJS.ProcessEnv = { ...process.env };
    env.THONNAS_ENV = context.env ?? env.THONNAS_ENV ?? 'development';
    env.THONNAS_EXPORT_NAME = context.exportName ?? '';
    env.THONNAS_GENERATOR_ARGS = spec.args ? JSON.stringify(spec.args) : '{}';
    env.THONNAS_COMPONENT_DIR = context.componentDir;
    if (context.projectRoot) {
      env.THONNAS_PROJECT_ROOT = context.projectRoot;
      const genEnv = context.env ?? env.THONNAS_ENV ?? 'development';
      const projectName = resolveThonnasProjectNameSync(context.projectRoot, genEnv);
      if (projectName) {
        env.THONNAS_PROJECT_NAME = projectName;
      }
    }
    if (context.rootDomain) {
      env.THONNAS_ROOT_DOMAIN = context.rootDomain;
    }
    if (context.infraGitTag) {
      env.THONNAS_GIT_TAG = context.infraGitTag;
    }
    if (context.deploySlug) {
      env.THONNAS_DEPLOY_SLUG = context.deploySlug;
    }

    const result = execSync(`node "${scriptPath}"`, {
      encoding: 'utf-8',
      env,
      timeout: 10000, // 10 second timeout
    });

    return result.trim();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Generator script "${spec.script}" failed: ${message}`);
  }
};

