import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { pathExists, resolveProjectRoot } from '../utils/fs-helpers';

// @intent Load provider by path; support both CJS and ESM (require() cannot load ESM).
declare const __filename: string;
const requireFromPath = createRequire(__filename);
const dynamicImport = new Function('u', 'return import(u)') as (u: string) => Promise<Record<string, unknown>>;

async function loadProviderModule(providerPath: string): Promise<Record<string, unknown>> {
  try {
    return requireFromPath(providerPath) as Record<string, unknown>;
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ERR_REQUIRE_ESM') {
      return dynamicImport(pathToFileURL(providerPath).href) as Promise<Record<string, unknown>>;
    }
    throw err;
  }
}

export interface SecretResolutionRequest {
  componentKey: string;
  componentAlias?: string;
  componentInstanceKey: string;
  secretName: string;
  env: string;
  /** Component directory for file-based providers */
  componentDir?: string;
}

export interface SecretStoreRequest extends SecretResolutionRequest {
  value: string;
}

export interface SecretProvider {
  id: string;
  priority: number;
  supportsEnv(env: string): boolean;
  resolve(request: SecretResolutionRequest): Promise<string | undefined>;
  store?(request: SecretStoreRequest): Promise<void>;
  /** Optional: delete secret from provider (used by config reset) */
  delete?(
    request: Omit<SecretResolutionRequest, 'componentDir'> & { componentKey: string },
  ): Promise<void>;
  /** Operator text from this backend when it was found but did not activate for env */
  activationHint?(env: string): string | undefined;
}

// @intent Manage discovery and invocation of secret providers sourced from other components.
const PROBE_ENVS = ['development', 'local', 'beta', 'staging', 'production', 'release'] as const;

interface DiscoveredBackend {
  id: string;
  provider?: SecretProvider;
}

export class SecretProviderRegistry {
  private providers: SecretProvider[] = [];
  private discoveredBackends: DiscoveredBackend[] = [];

  private constructor() {}

  static async create(projectRoot: string): Promise<SecretProviderRegistry> {
    const registry = new SecretProviderRegistry();
    await registry.loadDefaultProviders(projectRoot);
    return registry;
  }

  register(provider: SecretProvider): void {
    this.providers.push(provider);
    this.providers.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  }

  async resolve(request: SecretResolutionRequest): Promise<string | undefined> {
    for (const provider of this.providers) {
      if (!provider.supportsEnv(request.env)) {
        continue;
      }
      try {
        const value = await provider.resolve(request);
        if (value !== undefined && value !== null) {
          return value;
        }
      } catch (error) {
        if (process.env.CONFIG_THONNAS_DEBUG) {
          console.warn(`[config-thonnas] provider "${provider.id}" failed`, error);
        }
      }
    }
    return undefined;
  }

  // @intent Delete secrets via the provider that would store them (used by config reset)
  async deleteSecrets(requests: Array<Omit<SecretResolutionRequest, 'componentDir'> & { componentKey: string }>): Promise<void> {
    for (const req of requests) {
      for (const provider of this.providers) {
        if (!provider.supportsEnv(req.env) || typeof provider.delete !== 'function') continue;
        try {
          await provider.delete(req);
          break; // One provider per request (same as store)
        } catch (error) {
          if (process.env.CONFIG_THONNAS_DEBUG) {
            console.warn(`[config-thonnas] provider "${provider.id}" delete failed for ${req.componentKey}/${req.secretName}`, error);
          }
        }
      }
    }
  }

  /** Store secret; returns the provider id that performed the write (for logging). */
  async store(request: SecretStoreRequest): Promise<string> {
    for (const provider of this.providers) {
      if (!provider.supportsEnv(request.env) || typeof provider.store !== 'function') {
        continue;
      }
      await provider.store(request);
      return provider.id;
    }
    throw new Error(this.formatNoWritableError(request.env));
  }

  // @intent List contributed backends and append hint only on failed activation
  private formatNoWritableError(env: string): string {
    const lines = [`No writable secret provider available for environment "${env}".`];
    if (this.discoveredBackends.length === 0) {
      lines.push('No contributed secret backends were discovered (thonnas.secrets_provider).');
      return lines.join('\n');
    }
    lines.push('Discovered backends:');
    for (const discovered of this.discoveredBackends) {
      if (!discovered.provider) {
        lines.push(`- ${discovered.id}: failed to load`);
        continue;
      }
      const supported = PROBE_ENVS.filter((probe) => discovered.provider!.supportsEnv(probe));
      const supportText = supported.length
        ? supported.join(', ')
        : `none of probed envs (${PROBE_ENVS.join(', ')})`;
      lines.push(`- ${discovered.id}: ${supportText}`);
    }
    for (const discovered of this.discoveredBackends) {
      if (!discovered.provider || discovered.provider.supportsEnv(env)) continue;
      const hint = discovered.provider.activationHint?.(env);
      if (hint) {
        lines.push(hint);
      }
    }
    return lines.join('\n');
  }

  private async loadDefaultProviders(projectRoot: string): Promise<void> {
    this.register(createEnvSecretProvider());
    this.register(createEnvFileSecretProvider());
    // @intent Resolve projectRoot once so symlinked project roots and components are found
    const resolvedRoot = await resolveProjectRoot(projectRoot);
    await this.loadContributedProviders(resolvedRoot);
  }

  // @intent Scan components/*/thonnas-package.json for secrets_provider contributions
  private async loadContributedProviders(projectRoot: string): Promise<void> {
    const componentsDir = path.join(projectRoot, 'components');
    let names: string[];
    try {
      names = await fs.readdir(componentsDir);
    } catch {
      return;
    }
    await Promise.all(
      names.map((name) => this.tryLoadContribution(projectRoot, path.join(componentsDir, name))),
    );
  }

  private async tryLoadContribution(projectRoot: string, componentDir: string): Promise<void> {
    let resolvedDir: string;
    try {
      resolvedDir = await fs.realpath(componentDir);
    } catch {
      return;
    }
    const packagePath = path.join(resolvedDir, 'thonnas-package.json');
    if (!(await pathExists(packagePath))) {
      return;
    }
    let pkg: { thonnas?: { secrets_provider?: unknown } };
    try {
      pkg = JSON.parse(await fs.readFile(packagePath, 'utf-8')) as {
        thonnas?: { secrets_provider?: unknown };
      };
    } catch (error) {
      if (process.env.CONFIG_THONNAS_DEBUG) {
        console.warn('[config-thonnas] Failed to parse', packagePath, error);
      }
      return;
    }
    const raw = pkg.thonnas?.secrets_provider;
    const contrib = parseSecretsProviderContribution(raw);
    if (!contrib) {
      return;
    }
    this.discoveredBackends.push({ id: contrib.id });
    const slot = this.discoveredBackends[this.discoveredBackends.length - 1];
    const providerPath = await resolveModulePath(resolvedDir, contrib.module);
    if (!providerPath) {
      if (process.env.CONFIG_THONNAS_DEBUG) {
        console.warn('[config-thonnas] secrets_provider module not found', contrib.module, 'under', resolvedDir);
      }
      return;
    }
    try {
      const loaded = await loadProviderModule(providerPath);
      const factory = resolveFactory(loaded, contrib.export);
      if (typeof factory !== 'function') {
        if (process.env.CONFIG_THONNAS_DEBUG) {
          console.warn('[config-thonnas] secrets_provider export is not a factory', contrib.export);
        }
        return;
      }
      const provider = factory({ projectRoot }) as SecretProvider;
      if (!provider || typeof provider.supportsEnv !== 'function') {
        return;
      }
      slot.provider = provider;
      this.register(provider);
    } catch (error) {
      if (process.env.CONFIG_THONNAS_DEBUG) {
        console.warn('[config-thonnas] Failed to load secrets_provider', contrib.id, error);
      }
    }
  }
}

function parseSecretsProviderContribution(raw: unknown): {
  id: string;
  module: string;
  export: string;
  priority: number;
} | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  if (
    typeof rec.id !== 'string' ||
    typeof rec.module !== 'string' ||
    typeof rec.export !== 'string' ||
    typeof rec.priority !== 'number'
  ) {
    return null;
  }
  if (!rec.id || !rec.module || !rec.export) return null;
  return {
    id: rec.id,
    module: rec.module,
    export: rec.export,
    priority: rec.priority,
  };
}

function resolveFactory(
  loaded: Record<string, unknown>,
  exportName: string,
): ((opts: { projectRoot: string }) => SecretProvider) | undefined {
  const named = loaded[exportName];
  if (typeof named === 'function') {
    return named as (opts: { projectRoot: string }) => SecretProvider;
  }
  return undefined;
}

// @intent Resolve contributed module under the component dir only
async function resolveModulePath(componentDir: string, modulePath: string): Promise<string | null> {
  const joined = path.resolve(componentDir, modulePath);
  const relative = path.relative(componentDir, joined);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    return null;
  }
  const candidates = [joined, `${joined}.js`, `${joined}.cjs`];
  for (const candidate of candidates) {
    if (await pathExists(candidate)) return candidate;
  }
  return null;
}

const createEnvSecretProvider = (): SecretProvider => ({
  id: 'env-secrets',
  priority: 10,
  supportsEnv: () => true,
  async resolve({ secretName }) {
    if (process.env[secretName]) {
      return process.env[secretName];
    }
    const fileEnv = process.env[`${secretName}_FILE`];
    if (fileEnv) {
      try {
        const value = await fs.readFile(fileEnv, 'utf-8');
        return value.trim();
      } catch {
        return undefined;
      }
    }
    return undefined;
  },
});

// @intent Provider that reads existing secrets from component .env.{env} files.
// This preserves previously generated secrets, preventing regeneration on each config resolve.
// Priority 5 ensures it's checked before generating new values but after process.env.
const createEnvFileSecretProvider = (): SecretProvider => ({
  id: 'env-file-secrets',
  priority: 5,
  supportsEnv: () => true,
  async resolve({ secretName, env, componentDir }) {
    if (!componentDir) {
      return undefined;
    }

    const envFilePath = path.join(componentDir, `.env.${env}`);

    try {
      const content = await fs.readFile(envFilePath, 'utf-8');
      // Look for SECRET__<name>=<value> pattern
      const secretEnvName = `SECRET__${secretName}`;
      for (const line of content.split('\n')) {
        const trimmed = line.trim();
        // Skip comments and empty lines
        if (!trimmed || trimmed.startsWith('#')) continue;

        const eqIndex = trimmed.indexOf('=');
        if (eqIndex === -1) continue;

        const key = trimmed.slice(0, eqIndex);
        if (key === secretEnvName) {
          let value = trimmed.slice(eqIndex + 1);
          // Handle quoted values
          if ((value.startsWith('"') && value.endsWith('"')) ||
              (value.startsWith("'") && value.endsWith("'"))) {
            value = value.slice(1, -1);
          }
          return value;
        }
      }
    } catch {
      // File doesn't exist - that's okay, will generate new value
      return undefined;
    }

    return undefined;
  },
});

