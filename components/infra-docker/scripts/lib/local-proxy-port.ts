// @intent FEAT-016 phase 4: in a local development environment the reverse proxy may be published on a port other
// than 80 (the thonnas CLI gives every checkout of a project its own REVERSE_PROXY_HOST_PORT). A URL derived from an
// external endpoint that goes through the proxy must carry that port, or it points at another checkout's proxy.
// Deployed environments are never affected: the port is only read for `development` and `local`.

export interface PortedEndpoint {
  protocol?: string;
  host?: string;
  port?: number;
  url?: string;
}

const LOCAL_ENVS = new Set(['development', 'local']);

/**
 * The proxy host port to put into local external endpoints, or null when nothing changes: not a local
 * environment, the variable is unset or invalid, or it is the default 80.
 */
export function localProxyPort(env: string, vars: Record<string, string | undefined>): number | null {
  if (!LOCAL_ENVS.has(env)) return null;
  const raw = vars.REVERSE_PROXY_HOST_PORT?.trim();
  if (!raw || !/^\d+$/.test(raw)) return null;
  const port = parseInt(raw, 10);
  return port >= 1 && port <= 65535 && port !== 80 ? port : null;
}

// @intent A host is served by the local proxy when it is localhost, *.localhost, or the project's local root domain
// (THONNAS_LOCAL_ROOT) or a subdomain of it.
function isLocalHost(host: string, rootDomain?: string): boolean {
  const lower = host.toLowerCase();
  if (lower === 'localhost' || lower.endsWith('.localhost')) return true;
  const root = rootDomain?.trim().toLowerCase();
  return !!root && (lower === root || lower.endsWith(`.${root}`));
}

/**
 * Give an endpoint that is served through the local proxy (an http endpoint on `localhost`, `*.localhost` or the local
 * root domain, with no port or port 80) the proxy's host port. Endpoints with a prebuilt `url`, https endpoints and anything
 * on another host are returned untouched.
 */
export function withProxyPort<T extends PortedEndpoint>(
  endpoint: T | undefined,
  proxyPort: number | null,
  rootDomain?: string,
): T | undefined {
  if (!endpoint || proxyPort === null) return endpoint;
  if (endpoint.url) return endpoint;
  if (!endpoint.host || !isLocalHost(endpoint.host, rootDomain)) return endpoint;
  if ((endpoint.protocol ?? 'http').toLowerCase() !== 'http') return endpoint;
  if (endpoint.port !== undefined && endpoint.port !== 80) return endpoint;
  return { ...endpoint, port: proxyPort };
}

