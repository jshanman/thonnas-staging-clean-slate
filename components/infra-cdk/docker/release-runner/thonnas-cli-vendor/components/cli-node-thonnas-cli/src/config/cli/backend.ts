import { SecretProviderRegistry, type BackendInfo } from '../resolution/secret-provider-registry';
import { resolveProjectRoot } from '../utils/fs-helpers';

// @intent `thonnas config backend`: which secret backend serves an env, what it needs running, whether it is ready. Never reads a secret.

export interface BackendContext {
  projectRoot?: string;
  env?: string;
  registry?: SecretProviderRegistry;
}

export interface BackendResult {
  schemaVersion: 1;
  env: string;
  backend: {
    id: string;
    source: BackendInfo['source'];
    prerequisites: { composeServices: string[]; startScript?: string };
    ready: boolean;
  };
}

export async function handleBackend(ctx: BackendContext = {}): Promise<BackendResult> {
  const projectRoot = await resolveProjectRoot(ctx.projectRoot ?? process.cwd());
  const env = ctx.env ?? 'development';
  const registry = ctx.registry ?? (await SecretProviderRegistry.create(projectRoot));
  let info: BackendInfo;
  try {
    info = await registry.backendInfo(env);
  } catch (error) {
    // A backend that could not be read is exit 3 (same contract as `config get --secrets`); an invalid selection stays exit 1
    if (registry.degradedProviders().length > 0) throw Object.assign(error as Error, { exitCode: 3 });
    throw error;
  }
  return {
    schemaVersion: 1,
    env,
    backend: {
      id: info.id,
      source: info.source,
      prerequisites: { composeServices: info.prerequisites?.composeServices ?? [], ...(info.prerequisites?.startScript ? { startScript: info.prerequisites.startScript } : {}) },
      ready: info.ready,
    },
  };
}

export function formatBackend(result: BackendResult): string[] {
  const b = result.backend;
  const lines = [`Secret backend for ${result.env}: ${b.id} (${b.source === 'default' ? 'default' : `selected by ${b.source}`})`];
  lines.push(`Ready: ${b.ready ? 'yes' : 'no'}`);
  if (b.prerequisites.composeServices.length > 0) lines.push(`Needs running: ${b.prerequisites.composeServices.join(', ')}`);
  if (b.prerequisites.startScript) lines.push(`Started by: ${b.prerequisites.startScript}`);
  return lines;
}

