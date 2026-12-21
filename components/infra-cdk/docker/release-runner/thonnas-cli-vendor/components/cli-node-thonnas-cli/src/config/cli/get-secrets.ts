import path from 'node:path';
import { resolveProject, type SecretEnvEntry } from '../resolution/resolution-engine';
import { SecretProviderRegistry } from '../resolution/secret-provider-registry';
import { resolveProjectRoot } from '../utils/fs-helpers';
import { loadSecretTargets } from './secret-targets';
import { setRequestProjectRoot } from '../utils/request-context';

// @intent `thonnas config get --secrets --reveal`: print the secret environment of each component instance from the ACTIVE secret manager (FEAT-018 phase 4, AC-7.1/7.7).
// Values go to stdout only (the caller prints), nothing is written to disk, and an unreadable backend is a typed error (exit 3), never a partial result (P10).

export interface GetSecretsContext {
  projectRoot?: string;
  env?: string;
  /** Component key or instance key filter. */
  component?: string;
  registry?: SecretProviderRegistry;
}

export interface GetSecretsResult {
  schemaVersion: 1;
  env: string;
  /** True when generated env files still hold the secrets (no secure store active): consumers need not inject. */
  filesContainSecrets: boolean;
  components: Record<string, Record<string, string>>;
}

/** The secret backend could not be read (locked, denied, timed out, failed). Exit code 3. */
export class SecretBackendUnreadableError extends Error {
  readonly exitCode = 3;
  constructor(message: string) {
    super(message);
    this.name = 'SecretBackendUnreadableError';
  }
}

export async function handleGetSecrets(ctx: GetSecretsContext = {}): Promise<GetSecretsResult> {
  const projectRoot = await resolveProjectRoot(ctx.projectRoot ?? process.cwd());
  const env = ctx.env ?? 'development';
  setRequestProjectRoot(projectRoot);
  try {
    let registry: SecretProviderRegistry;
    try {
      registry = ctx.registry ?? (await SecretProviderRegistry.create(projectRoot));
    } catch (error) {
      throw new SecretBackendUnreadableError(error instanceof Error ? error.message : String(error));
    }
    const unreadable = (): SecretBackendUnreadableError | undefined => {
      const degraded = registry.degradedProviders();
      return degraded.length > 0 ? new SecretBackendUnreadableError(degraded.map((d) => d.hint).join('\n')) : undefined;
    };

    let filesContainSecrets: boolean;
    try {
      filesContainSecrets = !(await registry.keepsSecretsOutOfFiles(env));
    } catch (error) {
      throw unreadable() ?? error;
    }

    // @intent Phase 5: a selected backend that is not running must stop the start with a clear cause (exit 3), never look like missing secrets
    try {
      const info = await registry.backendInfo(env);
      if (info.selected && !info.ready) {
        const hint = registry.providerHint(info.id, env);
        const services = info.prerequisites?.composeServices.length ? ` Needs: ${info.prerequisites.composeServices.join(', ')}.` : '';
        throw new SecretBackendUnreadableError(`Secret backend "${info.id}" is not ready for "${env}".${services}${hint ? ` ${hint}` : ''}`);
      }
    } catch (error) {
      if (error instanceof SecretBackendUnreadableError) throw error;
      throw unreadable() ?? error;
    }

    registry.deferSecretReads(env, false);
    const sink: SecretEnvEntry[] = [];
    try {
      await resolveProject({
        rootDir: projectRoot,
        environments: [env],
        outputDir: path.join(projectRoot, 'project', 'generated', 'config'),
        skipInfraDerivations: true,
        strict: true,
        writeFiles: false,
        collectSecretEnv: sink,
        deferSecrets: false,
        secretRegistry: registry,
      });
    } catch (error) {
      // A locked keychain reads as "missing" deep in the engine; report the real cause
      throw unreadable() ?? error;
    }
    // A backend that locked part-way through leaves earlier reads fine; nothing partial is returned
    const late = unreadable();
    if (late) throw late;

    // @intent A required user-provided secret with no value is a failure (exit 1), not an empty injection
    const have = new Set(sink.filter((e) => e.value !== '').map((e) => `${e.instanceKey}|${e.name}`));
    const scope = ctx.component?.trim();
    const missing = (await loadSecretTargets(projectRoot, env))
      .filter((t) => !scope || t.componentKey === scope || t.componentInstanceKey === scope)
      .filter((t) => t.userProvided && t.required && !have.has(`${t.componentInstanceKey}|SECRET__${t.name}`))
      .map((t) => `${t.scope}: ${t.name}`);
    if (missing.length > 0) {
      throw new Error(`Required secret(s) have no value: ${missing.join(', ')}. Set them with \`thonnas config set-secret <name> --env ${env}\`.`);
    }

    const wanted = ctx.component?.trim();
    const components: Record<string, Record<string, string>> = {};
    for (const entry of sink) {
      if (wanted && entry.componentKey !== wanted && entry.instanceKey !== wanted) continue;
      (components[entry.instanceKey] ??= {})[entry.name] = entry.value;
    }
    return { schemaVersion: 1, env, filesContainSecrets, components };
  } finally {
    setRequestProjectRoot(undefined);
  }
}

// @intent `--format env`: one NAME=value line per variable for a single component; refuses values a line-based format cannot carry
export function formatSecretsEnv(result: GetSecretsResult): string {
  const keys = Object.keys(result.components);
  if (keys.length !== 1) {
    throw new Error(keys.length === 0 ? 'No secrets were found for that component.' : `--format env needs one component; matched: ${keys.join(', ')}. Use --format json.`);
  }
  const lines: string[] = [];
  for (const [name, value] of Object.entries(result.components[keys[0]])) {
    if (/[\r\n]/.test(value)) throw new Error(`Secret variable ${name} contains a newline; use --format json.`);
    lines.push(`${name}=${value}`);
  }
  return lines.join('\n');
}

