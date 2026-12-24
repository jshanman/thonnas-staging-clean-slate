/**
 * Minimal thonnas-infra.json internal-endpoint reader for `thonnas infra graph`.
 *
 * This is a genuinely new responsibility for cli-node-thonnas-cli -- until now,
 * only infra-cdk and infra-docker parsed thonnas-infra.json, each with their own
 * independent logic. This reader is deliberately narrow: it extracts only what
 * the graph needs (host token + container/host port declarations for internal
 * endpoints), not the full strategies/derivations/secrets shape those two
 * components' own generators handle for their own purposes.
 *
 * Host token convention: `{componentHost}` in an endpoint's `host` field
 * resolves to the instance's alias if it has one, else its bare component key
 * -- the same fallback ComponentPackageMetadata.componentAlias already
 * represents, just spelled out as a token so thonnas-infra.json can stay
 * data (JSON), not code. Existing tokens (`{env}`, `{component}`,
 * `{rootDomain}`) are untouched; `{componentHost}` is new and additive.
 */

import * as fs from 'fs-extra';
import * as path from 'path';

export interface HostPortRangeSpec {
  defaultHostPort: number;
  /** Inclusive [min, max] to scan if defaultHostPort is already claimed by another instance. */
  hostPortRange: [number, number];
}

export interface RawInternalEndpoint {
  host?: string;
  port?: number;
  publish?: HostPortRangeSpec;
  /**
   * The real docker-compose service name dependents should `depends_on:`/target via `{serviceName}`
   * for this endpoint. Required whenever `host` is a deliberate literal that isn't the
   * `{componentHost}` token and isn't the component's own bare key -- e.g. a multi-service
   * component's network alias for one specific sub-service (metrics-otel-signoz declares
   * host: "metrics-otel-signoz-collector" for runtime DNS, and serviceName: "otel-collector" for
   * the real compose service that alias resolves to). Unused for the common single-service case,
   * where alias ?? componentKey already IS the real service name.
   */
  serviceName?: string;
}

/** One instance's declared internal endpoints for a given env, keyed by endpoint name (e.g. "primary", "events"). */
export type InternalEndpoints = Record<string, RawInternalEndpoint>;

/**
 * Read thonnas-infra.json's `default` block merged with the env-specific block's
 * `endpoints.internal` (env-specific entries override default, matching the
 * merge direction already used by infra-cdk/infra-docker's own generators).
 * Returns {} if the file doesn't exist or has no internal endpoints -- not
 * every component publishes network endpoints, and that's a normal, common case.
 */
export async function readInternalEndpoints(componentDir: string, env: string): Promise<InternalEndpoints> {
  const filePath = path.join(componentDir, 'thonnas-infra.json');
  if (!(await fs.pathExists(filePath))) {
    return {};
  }
  let raw: Record<string, unknown>;
  try {
    raw = await fs.readJSON(filePath);
  } catch {
    return {};
  }
  const defaultBlock = (raw.default as { endpoints?: { internal?: InternalEndpoints } } | undefined)?.endpoints
    ?.internal;
  const envBlock = (raw[env] as { endpoints?: { internal?: InternalEndpoints } } | undefined)?.endpoints?.internal;
  return { ...(defaultBlock ?? {}), ...(envBlock ?? {}) };
}

interface RawStrategySlot {
  key?: string;
}

/**
 * Resolve which strategy keys are active for a component+env, reading only `thonnas-infra.json`
 * (never docker-compose.yml). Real files mix two env-block conventions (a top-level sibling key
 * for beta/staging/production, `environments.<env>` nesting for development) -- check both, same
 * defensive merge infra-cdk's own `loadReleaseExtras` already uses for this exact shape. Returns
 * undefined when the component declares no `strategies` block at all for this env (the common
 * bare local-dev case), distinct from an empty array (a `strategies` block exists but every slot
 * is keyless -- treated as "has strategies" by the one real caller, `resolveNodeServiceName`,
 * which only cares whether `infra.container.compose-host` is present).
 */
export async function readActiveStrategyKeys(componentDir: string, env: string): Promise<string[] | undefined> {
  const filePath = path.join(componentDir, 'thonnas-infra.json');
  if (!(await fs.pathExists(filePath))) {
    return undefined;
  }
  let raw: Record<string, unknown>;
  try {
    raw = await fs.readJSON(filePath);
  } catch {
    return undefined;
  }
  const envBlock = (raw[env] ?? (raw.environments as Record<string, unknown> | undefined)?.[env]) as
    | { strategies?: Record<string, RawStrategySlot | undefined> }
    | undefined;
  const defaultBlock = raw.default as { strategies?: Record<string, RawStrategySlot | undefined> } | undefined;
  const strategies = { ...(defaultBlock?.strategies ?? {}), ...(envBlock?.strategies ?? {}) };
  if (Object.keys(strategies).length === 0) {
    return undefined;
  }
  return Object.values(strategies)
    .map((slot) => slot?.key)
    .filter((key): key is string => Boolean(key));
}

/** Resolve the `{componentHost}` token: alias if present, else the bare component key. */
export function resolveComponentHost(componentKey: string, componentAlias?: string): string {
  return componentAlias ?? componentKey;
}

export function substituteComponentHostToken(host: string, componentKey: string, componentAlias?: string): string {
  return host.replaceAll('{componentHost}', resolveComponentHost(componentKey, componentAlias));
}

/**
 * Resolve a declared internal-endpoint host into the value other components should actually use
 * (env-var derivations, connection strings) -- as opposed to the endpoint's `serviceName`, which
 * is the real compose service name needed for `depends_on:` and may legitimately differ (see
 * RawInternalEndpoint.serviceName). Three declared forms, in order of precedence:
 *  - contains `{componentHost}` -> substitute (new-convention, alias-aware components).
 *  - equals the component's own bare key -> a pre-token-convention self-reference (e.g. api-nest's
 *    thonnas-infra.json literally says "api-nest"); still honor aliasing here, so an aliased
 *    instance's dependents follow the alias instead of a stale duplicate host.
 *  - anything else -> a deliberate, distinct literal (e.g. a multi-service component's network
 *    alias for one specific sub-service) -- used verbatim, untouched by aliasing.
 * Falls back to resolveComponentHost when there's no declared host at all.
 */
export function resolveDeclaredHost(declaredHost: string | undefined, componentKey: string, componentAlias?: string): string {
  if (!declaredHost) return resolveComponentHost(componentKey, componentAlias);
  if (declaredHost.includes('{componentHost}')) return substituteComponentHostToken(declaredHost, componentKey, componentAlias);
  if (declaredHost === componentKey) return resolveComponentHost(componentKey, componentAlias);
  return declaredHost;
}

