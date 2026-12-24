import { assertSafeDeploymentId, isAllowedRegistryUrl } from './names';

// @intent FEAT-010: the ONE state object (state.json) the beacon reads on every run. Deployment id, registry URL and manifest live
// together so they can never disagree. Contains no secret.

export interface BeaconState {
  projectId: string;
  env: string;
  deploymentId: string;
  registryUrl: string;
  deployedAt: string;
  packages: Array<{ packageId: string; version: string }>;
}

const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

/** Returns the state or undefined when absent/invalid (the beacon then stays silent). */
export function parseBeaconState(text: string | undefined): BeaconState | undefined {
  if (!text) return undefined;
  try {
    const v = JSON.parse(text) as Partial<BeaconState>;
    if (!str(v.projectId) || !str(v.env) || !str(v.deploymentId) || !str(v.registryUrl) || !str(v.deployedAt)) return undefined;
    if (!Array.isArray(v.packages)) return undefined;
    if (!v.packages.every((p) => p && str((p as { packageId?: unknown }).packageId) && str((p as { version?: unknown }).version))) return undefined;
    assertSafeDeploymentId(v.deploymentId);
    if (!isAllowedRegistryUrl(v.registryUrl)) return undefined;
    return {
      projectId: v.projectId,
      env: v.env,
      deploymentId: v.deploymentId,
      registryUrl: v.registryUrl,
      deployedAt: v.deployedAt,
      packages: v.packages.map((p) => ({ packageId: p.packageId, version: p.version })),
    };
  } catch {
    return undefined;
  }
}

