import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { pathExists, resolveProjectRoot } from '../utils/fs-helpers';
import { createOsKeychainProvider, OS_KEYCHAIN_PROVIDER_ID } from './keychain/provider';
import { selectKeychainAdapter } from './keychain/select';
import type { KeychainAdapter } from './keychain/types';
import { loadBackendConfig, selectBackend, type BackendSelection } from './secret-backend-selection';
import type { ProjectConfigFile } from '../utils/project-config';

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
  /** delete only: leave a fallback file that other environments share (migrate-secrets sets this). */
  keepSharedFallback?: boolean;
}

export interface SecretStoreRequest extends SecretResolutionRequest {
  value: string;
}

export interface SecretProvider {
  id: string;
  priority: number;
  supportsEnv(env: string): boolean;
  resolve(request: SecretResolutionRequest): Promise<string | undefined>;
  /**
   * Optional: true when the secret is held, without reading its value (for example AWS DescribeSecret, which needs no value-read
   * permission). Pre-merge checks use it so their credentials never have to be able to read secret values. Providers without it are
   * checked through `resolve`. A backend that cannot be queried throws an error with `degradesProvider`, never returns false.
   */
  exists?(request: SecretResolutionRequest): Promise<boolean>;
  store?(request: SecretStoreRequest): Promise<void>;
  /** Optional: delete secret from provider (config reset, delete-secret, migrate-secrets); a missing entry is success */
  delete?(request: SecretResolutionRequest): Promise<void>;
  /** Operator text from this backend when it was found but did not activate for env */
  activationHint?(env: string): string | undefined;
  /** Optional: false when the backend exists but cannot be used right now (no keyring, disabled). Cheap and cached per run. */
  available?(): Promise<boolean>;
  /** True for backends that keep values in plaintext on disk (env files, docker secret files). */
  insecureAtRest?: boolean;
  /**
   * Phase 5: services this backend needs running before it can be read (values-free). `composeServices` are brought up and awaited by
   * infra-docker's start helper; `startScript` (project-relative) is run instead for backends compose alone cannot start.
   */
  prerequisites?(env: string): BackendPrerequisites | undefined;
  /** Phase 5: `store` may be attempted while `available()` is false because the provider starts its own service when asked to write. */
  startOnStore?: boolean;
}

export interface BackendPrerequisites {
  composeServices: string[];
  startScript?: string;
}

export interface BackendInfo {
  id: string;
  /** `default` when nothing was selected. */
  source: BackendSelection['source'] | 'default';
  selected: boolean;
  prerequisites?: BackendPrerequisites;
  ready: boolean;
}

/** Never leaves the process: returned for reads of a deferred env so strict resolution does not fail, and never written (see deferSecretReads). */
export const DEFERRED_SECRET_PLACEHOLDER = '\u0000thonnas-deferred-secret\u0000';

export interface SecretLookup {
  value: string;
  providerId: string;
}

export interface DegradedProvider {
  id: string;
  hint: string;
}

export interface SecretProviderRegistryOptions {
  /** Keychain adapter; undefined selects by THONNAS_KEYCHAIN_ADAPTER / platform, null registers no keychain. */
  keychainAdapter?: KeychainAdapter | null;
  env?: NodeJS.ProcessEnv;
  /** Receives one-time operator warnings (default: console.warn). */
  warn?: (message: string) => void;
}

// @intent Manage discovery and invocation of secret providers sourced from other components.
const ENV_SECRETS_PROVIDER_ID = 'env-secrets';
const GLOBAL_WARNED = new Set<string>();
const PROBE_ENVS = ['development', 'local', 'beta', 'staging', 'production', 'release'] as const;

interface DiscoveredBackend {
  id: string;
  provider?: SecretProvider;
}

export class SecretProviderRegistry {
  private providers: SecretProvider[] = [];
  private discoveredBackends: DiscoveredBackend[] = [];
  private degraded = new Map<string, string>();
  private warned = new Set<string>();
  private warn: (message: string) => void = (m) => console.warn(m);
  private options: SecretProviderRegistryOptions = {};
  private backendConfig: ProjectConfigFile = { default: {} };
  private deferredEnvs = new Set<string>();

  private constructor() {}

  static async create(projectRoot: string, options: SecretProviderRegistryOptions = {}): Promise<SecretProviderRegistry> {
    const registry = new SecretProviderRegistry();
    registry.options = options;
    if (options.warn) registry.warn = options.warn;
    registry.backendConfig = await loadBackendConfig(projectRoot);
    await registry.loadDefaultProviders(projectRoot);
    return registry;
  }

  // @intent Warn once per process per key so repeated resolves never spam the operator
  private warnOnce(key: string, message: string): void {
    const shared = !this.options.warn;
    if (this.warned.has(key) || (shared && GLOBAL_WARNED.has(key))) return;
    this.warned.add(key);
    if (shared) GLOBAL_WARNED.add(key);
    this.warn(message);
  }

  /** The backend a project selected for this env (THONNAS_SECRETS_BACKEND), if any. */
  selectedBackendFor(env: string): BackendSelection | undefined {
    return selectBackend(this.backendConfig, env, this.options.env ?? process.env);
  }

  // @intent Phase 5: an explicit selection overrides supportsEnv; only the selected provider (plus the read-only env-var provider) serves that env
  private serves(provider: SecretProvider, env: string): boolean {
    const selected = this.selectedBackendFor(env);
    if (!selected) return provider.supportsEnv(env);
    // Selecting the keychain explicitly keeps the full default chain around it (plaintext sources stay visible to migrate-secrets)
    if (selected.id === OS_KEYCHAIN_PROVIDER_ID) return provider.id === selected.id || provider.supportsEnv(env);
    return provider.id === selected.id || provider.id === ENV_SECRETS_PROVIDER_ID;
  }

  // @intent An unknown selected id is an error that lists what was discovered; never a silent fall back to another backend (AC-6.11)
  private assertSelectionKnown(env: string): void {
    const selected = this.selectedBackendFor(env);
    if (!selected || this.providers.some((p) => p.id === selected.id)) return;
    const known = [...new Set([...this.providers.map((p) => p.id), ...this.discoveredBackends.map((d) => d.id)])].sort();
    throw new Error(
      `Secret backend "${selected.id}" (THONNAS_SECRETS_BACKEND for "${env}") was not found. Available backends: ${known.join(', ') || 'none'}.`,
    );
  }

  /** Phase 5: which backend serves this env, what it needs running, and whether it is usable now. A degrading probe error propagates. */
  async backendInfo(env: string): Promise<BackendInfo> {
    this.assertSelectionKnown(env);
    const selected = this.selectedBackendFor(env);
    const provider = selected
      ? this.providers.find((p) => p.id === selected.id)
      : this.providers.find((p) => p.supportsEnv(env) && p.id !== ENV_SECRETS_PROVIDER_ID && p.id !== 'env-file-secrets') ?? this.providers.find((p) => p.supportsEnv(env));
    if (!provider) return { id: 'none', source: 'default', selected: false, ready: false };
    const prerequisites = provider.prerequisites?.(env);
    let ready = true;
    if (typeof provider.available === 'function') {
      try {
        ready = await provider.available();
      } catch (error) {
        const e = error as { degradesProvider?: boolean; hint?: string };
        if (e?.degradesProvider) {
          const hint = e.hint ?? `Secret backend "${provider.id}" could not be reached.`;
          this.degraded.set(provider.id, hint);
          throw new Error(hint);
        }
        throw error;
      }
    }
    return { id: provider.id, source: selected ? selected.source : 'default', selected: Boolean(selected), prerequisites, ready };
  }

  /**
   * Phase 5 deferred resolve: for an env whose selected backend needs services that start later, reads return a placeholder instead of
   * failing or generating. Only valid when secrets are omitted from files and nothing is stored; the engine enables it and `config get --secrets` never does.
   */
  deferSecretReads(env: string, on: boolean): void {
    if (on) this.deferredEnvs.add(env);
    else this.deferredEnvs.delete(env);
  }

  /** Backends whose reads failed (locked, denied, timed out) during this run; callers must not treat their secrets as missing. */
  degradedProviders(): DegradedProvider[] {
    return [...this.degraded.entries()].map(([id, hint]) => ({ id, hint }));
  }

  // @intent Refuse to generate-and-store a secret over a backend that could not be read (a failed read is not "missing")
  assertNotDegraded(env: string): void {
    for (const provider of this.providers) {
      const hint = this.degraded.get(provider.id);
      if (hint && this.serves(provider, env)) {
        throw new Error(
          `Secret backend "${provider.id}" could not be read, so missing secrets are not generated for "${env}". ${hint}`,
        );
      }
    }
  }

  // @intent Phase 4: true when this env's secrets live in a secure store (OS keychain), so generated env files must not carry them.
  // A degrading probe error propagates (a failed probe is not "false"; Phase 3 L-1), so config resolve fails with the hint instead of writing plaintext.
  async keepsSecretsOutOfFiles(env: string): Promise<boolean> {
    const procEnv = this.options.env ?? process.env;
    if (procEnv.THONNAS_PLAINTEXT_SECRET_FILES === '1') return false;
    // @intent Phase 5: with no selection this is exactly the Phase 4 keychain rule (beta and every unselected env unchanged)
    const selected = this.selectedBackendFor(env);
    if (selected) this.assertSelectionKnown(env);
    const provider = this.providers.find((p) => p.id === (selected ? selected.id : OS_KEYCHAIN_PROVIDER_ID));
    if (!provider || provider.insecureAtRest || !this.serves(provider, env)) return false;
    // A backend that runs in containers cannot be probed before start; it is a secure store by declaration
    if (selected && provider.prerequisites?.(env)) return true;
    if (typeof provider.available !== 'function') return Boolean(selected);
    try {
      return await provider.available();
    } catch (error) {
      const e = error as { degradesProvider?: boolean; hint?: string };
      if (e?.degradesProvider) {
        const hint = e.hint ?? `Secret backend "${provider.id}" could not be reached.`;
        this.degraded.set(provider.id, hint);
        throw new Error(hint);
      }
      throw error;
    }
  }

  register(provider: SecretProvider): void {
    this.providers.push(provider);
    this.providers.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  }

  async resolve(request: SecretResolutionRequest): Promise<string | undefined> {
    return (await this.resolveDetailed(request))?.value;
  }

  // @intent Resolve and report which provider held the value; a degrading failure disables that provider for the run and warns once
  async resolveDetailed(request: SecretResolutionRequest): Promise<SecretLookup | undefined> {
    this.assertSelectionKnown(request.env);
    if (this.deferredEnvs.has(request.env)) return { value: DEFERRED_SECRET_PLACEHOLDER, providerId: 'deferred' };
    for (const provider of this.providers) {
      if (!this.serves(provider, request.env) || this.degraded.has(provider.id)) {
        continue;
      }
      if (await this.isIdleOptionalBackend(provider, request.env)) continue;
      try {
        const value = await provider.resolve(request);
        if (value !== undefined && value !== null) {
          return { value, providerId: provider.id };
        }
      } catch (error) {
        const e = error as { degradesProvider?: boolean; hint?: string };
        if (e?.degradesProvider) {
          const hint = e.hint ?? `Secret backend "${provider.id}" could not be read.`;
          this.degraded.set(provider.id, hint);
          this.warnOnce(`degraded:${provider.id}`, `[thonnas] ${hint}`);
        }
        if (process.env.CONFIG_THONNAS_DEBUG) {
          console.warn(`[config-thonnas] provider "${provider.id}" failed`, error);
        }
      }
    }
    return undefined;
  }

  // @intent Presence check that never needs value-read access: use a provider's `exists` when it has one, else fall back to resolve
  async existsDetailed(request: SecretResolutionRequest): Promise<{ providerId: string } | undefined> {
    this.assertSelectionKnown(request.env);
    if (this.deferredEnvs.has(request.env)) return { providerId: 'deferred' };
    for (const provider of this.providers) {
      if (!this.serves(provider, request.env) || this.degraded.has(provider.id)) continue;
      if (await this.isIdleOptionalBackend(provider, request.env)) continue;
      try {
        if (typeof provider.exists === 'function') {
          if (await provider.exists(request)) return { providerId: provider.id };
        } else {
          const value = await provider.resolve(request);
          if (value !== undefined && value !== null) return { providerId: provider.id };
        }
      } catch (error) {
        const e = error as { degradesProvider?: boolean; hint?: string };
        if (e?.degradesProvider) {
          const hint = e.hint ?? `Secret backend "${provider.id}" could not be read.`;
          this.degraded.set(provider.id, hint);
          this.warnOnce(`degraded:${provider.id}`, `[thonnas] ${hint}`);
        }
        if (process.env.CONFIG_THONNAS_DEBUG) {
          console.warn(`[config-thonnas] provider "${provider.id}" exists-check failed`, error);
        }
      }
    }
    return undefined;
  }

  // @intent Review fix: when no backend is selected, a service backend that is merely not running (LocalStack stopped) is not an error and not a
  // holder. Only an explicit selection makes "not running" a failure. Keychain-like providers (no prerequisites) are never skipped here.
  private async isIdleOptionalBackend(provider: SecretProvider, env: string): Promise<boolean> {
    if (this.selectedBackendFor(env) || !provider.prerequisites || typeof provider.available !== 'function') return false;
    try {
      return !(await provider.available());
    } catch {
      return false;
    }
  }

  /** Which provider holds the secret, without keeping the value. */
  async locate(request: SecretResolutionRequest): Promise<string | undefined> {
    return (await this.resolveDetailed(request))?.providerId;
  }

  // @intent Providers that currently hold the secret (value dropped immediately); used by delete-secret and migrate-secrets
  async holders(request: SecretResolutionRequest): Promise<Array<{ id: string; insecureAtRest: boolean; canDelete: boolean }>> {
    this.assertSelectionKnown(request.env);
    const out: Array<{ id: string; insecureAtRest: boolean; canDelete: boolean }> = [];
    for (const provider of this.providers) {
      if (!this.serves(provider, request.env)) continue;
      if (await this.isIdleOptionalBackend(provider, request.env)) continue;
      // @intent Review fix: a backend that cannot be read must not look empty to delete-secret / migrate-secrets
      const hintOf = (): string => this.degraded.get(provider.id) ?? `Secret backend "${provider.id}" could not be read.`;
      if (this.degraded.has(provider.id)) throw new Error(hintOf());
      try {
        const value = await provider.resolve(request);
        if (value !== undefined && value !== null) {
          out.push({ id: provider.id, insecureAtRest: provider.insecureAtRest === true, canDelete: typeof provider.delete === 'function' });
        }
      } catch (error) {
        const e = error as { degradesProvider?: boolean; hint?: string };
        if (e?.degradesProvider) {
          const hint = e.hint ?? `Secret backend "${provider.id}" could not be read.`;
          this.degraded.set(provider.id, hint);
          throw new Error(hint);
        }
        /* a non-keychain provider that cannot be read holds nothing we can act on */
      }
    }
    return out;
  }

  /** Delete from every provider that holds the secret and can delete; returns provider ids that were asked to delete. */
  async deleteFromHolders(request: SecretResolutionRequest): Promise<string[]> {
    const deleted: string[] = [];
    for (const holder of await this.holders(request)) {
      if (!holder.canDelete) continue;
      const provider = this.providers.find((p) => p.id === holder.id)!;
      await provider.delete!(request);
      deleted.push(holder.id);
    }
    return deleted;
  }

  /** Delete from one named provider (migrate-secrets removes only the plaintext source). */
  async deleteFrom(providerId: string, request: SecretResolutionRequest): Promise<void> {
    const provider = this.providers.find((p) => p.id === providerId);
    if (!provider || typeof provider.delete !== 'function') {
      throw new Error(`Secret provider "${providerId}" cannot delete values.`);
    }
    await provider.delete(request);
  }

  /** Read from one named provider (migrate-secrets reads the source and verifies the keychain copy). */
  async resolveFrom(providerId: string, request: SecretResolutionRequest): Promise<string | undefined> {
    const provider = this.providers.find((p) => p.id === providerId);
    return provider ? provider.resolve(request) : undefined;
  }

  /** Store into one named provider (migrate-secrets writes the keychain explicitly). */
  async storeIn(providerId: string, request: SecretStoreRequest): Promise<void> {
    this.assertSelectionKnown(request.env);
    const provider = this.providers.find((p) => p.id === providerId);
    if (!provider || typeof provider.store !== 'function') {
      throw new Error(`Secret provider "${providerId}" cannot store values.`);
    }
    if (!this.serves(provider, request.env)) {
      throw new Error(`Secret provider "${providerId}" does not serve "${request.env}" in this project (selected backend: ${this.selectedBackendFor(request.env)?.id ?? 'default'}).`);
    }
    await provider.store(request);
  }

  /** False when the provider is missing, or exists but reports itself unusable right now (no keyring, disabled). */
  async providerAvailable(providerId: string): Promise<boolean> {
    const provider = this.providers.find((p) => p.id === providerId);
    if (!provider) return false;
    return typeof provider.available === 'function' ? provider.available() : true;
  }

  providerHint(providerId: string, env: string): string | undefined {
    return this.providers.find((p) => p.id === providerId)?.activationHint?.(env);
  }

  hasProvider(providerId: string, env: string): boolean {
    const provider = this.providers.find((p) => p.id === providerId);
    return Boolean(provider && this.serves(provider, env));
  }

  // @intent Delete secrets via the provider that would store them (used by config reset)
  async deleteSecrets(requests: Array<Omit<SecretResolutionRequest, 'componentDir'> & { componentKey: string; componentDir?: string }>): Promise<void> {
    for (const req of requests) {
      this.assertSelectionKnown(req.env);
      for (const provider of this.providers) {
        if (!this.serves(provider, req.env) || typeof provider.delete !== 'function') continue;
        if (await this.isIdleOptionalBackend(provider, req.env)) continue;
        try {
          // @intent Delete from every holder (keychain, docker-secrets files, env file), not just the first, so a reset really clears the secret
          await provider.delete(req);
        } catch (error) {
          // @intent Review fix: a failed delete (locked keychain) must not look like a successful reset
          this.warnOnce(
            `delete-failed:${provider.id}`,
            `[thonnas] Could not delete secrets from "${provider.id}"; some may remain. ${(error as { hint?: string })?.hint ?? ''}`.trim(),
          );
        }
      }
    }
  }

  /** Store secret; returns the provider id that performed the write (for logging). */
  async store(request: SecretStoreRequest): Promise<string> {
    this.assertSelectionKnown(request.env);
    // @intent A backend that could not be read earlier in the run is not silently replaced by a weaker one
    for (const provider of this.providers) {
      const hint = this.degraded.get(provider.id);
      if (hint && this.serves(provider, request.env) && typeof provider.store === 'function') {
        throw new Error(hint);
      }
    }
    let unavailableHint: string | undefined;
    let skippedProvider: string | undefined;
    for (const provider of this.providers) {
      if (!this.serves(provider, request.env) || typeof provider.store !== 'function') {
        continue;
      }
      let isAvailable = true;
      if (typeof provider.available === 'function' && !provider.startOnStore) {
        try {
          isAvailable = await provider.available();
        } catch (error) {
          const e = error as { degradesProvider?: boolean; hint?: string };
          if (!e?.degradesProvider) throw error;
          const hint = e.hint ?? `Secret backend "${provider.id}" could not be reached.`;
          this.degraded.set(provider.id, hint);
          throw new Error(hint);
        }
      }
      if (!isAvailable) {
        unavailableHint ??= provider.activationHint?.(request.env) ?? `Secret backend "${provider.id}" is not available.`;
        skippedProvider ??= provider.id;
        continue;
      }
      if (skippedProvider && provider.insecureAtRest) {
        this.warnOnce(
          `fallback:${skippedProvider}:${provider.id}`,
          `[thonnas] "${skippedProvider}" is unavailable, so this secret is stored by "${provider.id}", which keeps it in plaintext on disk. ${unavailableHint ?? ''}`.trim(),
        );
      }
      await provider.store(request);
      return provider.id;
    }
    if (unavailableHint) {
      throw new Error(`${this.formatNoWritableError(request.env)}\n${unavailableHint}`);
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
    // @intent Built-in default for local envs; null disables, undefined selects by THONNAS_KEYCHAIN_ADAPTER / platform (AC-6.1)
    const adapter =
      this.options.keychainAdapter === null
        ? undefined
        : (this.options.keychainAdapter ?? selectKeychainAdapter(this.options.env ?? process.env));
    if (adapter) {
      this.register(createOsKeychainProvider({ projectRoot, adapter, env: this.options.env }));
    }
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
    // @intent A component may contribute more than one secrets_provider (e.g. a plain
    // name-based store plus a managed-connection-aware one at a different priority)
    const contribs = parseSecretsProviderContributions(raw);
    for (const contrib of contribs) {
      await this.loadOneContribution(projectRoot, resolvedDir, contrib);
    }
  }

  private async loadOneContribution(
    projectRoot: string,
    resolvedDir: string,
    contrib: { id: string; module: string; export: string; priority: number },
  ): Promise<void> {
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

interface SecretsProviderContribution {
  id: string;
  module: string;
  export: string;
  priority: number;
}

function parseSecretsProviderContribution(raw: unknown): SecretsProviderContribution | null {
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

// @intent A component's thonnas.secrets_provider may be one object (legacy) or an array of them
// (so a single component, e.g. infra-cdk, can contribute several providers at different priorities).
function parseSecretsProviderContributions(raw: unknown): SecretsProviderContribution[] {
  if (Array.isArray(raw)) {
    return raw.map(parseSecretsProviderContribution).filter((c): c is SecretsProviderContribution => c !== null);
  }
  const single = parseSecretsProviderContribution(raw);
  return single ? [single] : [];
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
  id: ENV_SECRETS_PROVIDER_ID,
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
  insecureAtRest: true,
  supportsEnv: () => true,
  // @intent Remove the SECRET__<name> line from the component's .env.<env> (migrate-secrets --delete-source, config reset); no file or line is success
  async delete({ secretName, env, componentDir }) {
    if (!componentDir) return;
    const envFilePath = path.join(componentDir, `.env.${env}`);
    let content: string;
    try {
      content = await fs.readFile(envFilePath, 'utf-8');
    } catch {
      return;
    }
    const prefix = `SECRET__${secretName}=`;
    const lines = content.split('\n');
    const kept = lines.filter((line) => !line.trim().startsWith(prefix));
    if (kept.length !== lines.length) {
      await fs.writeFile(envFilePath, kept.join('\n'), 'utf-8');
    }
  },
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

