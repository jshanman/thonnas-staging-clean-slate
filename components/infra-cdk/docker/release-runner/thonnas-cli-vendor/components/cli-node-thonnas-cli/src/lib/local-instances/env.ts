import { ResolvedInstance } from './types';

export interface InstanceEnv {
  THONNAS_INSTANCE: string;
  THONNAS_INSTANCE_PRIMARY: 'true' | 'false';
  /** Allocated host ports that differ from the component's default, by env var name. */
  [portKey: string]: string;
}

/**
 * Env vars every component script receives; runtime-specific names (network, volumes) derive from THONNAS_INSTANCE.
 * A port variable is added only when its allocated value differs from the manifest default, so the primary
 * checkout receives nothing extra and values a user keeps in `.env` stay in force for it.
 *
 * @usecase LocalInstanceIsolation
 */
export function buildInstanceEnv(resolved: ResolvedInstance): InstanceEnv {
  const env: InstanceEnv = {
    THONNAS_INSTANCE: resolved.instance,
    THONNAS_INSTANCE_PRIMARY: resolved.primary ? 'true' : 'false',
  };
  for (const [key, port] of Object.entries(resolved.ports ?? {})) {
    const def = resolved.portDefaults?.[key];
    if (def === undefined || def !== port) env[key] = String(port);
  }
  return env;
}

