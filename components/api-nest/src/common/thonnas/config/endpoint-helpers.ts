import type {
  ComponentEndpoints,
  EndpointDescriptor,
  EndpointSet,
} from './types';

// @intent Best-effort parse helper for *_ENDPOINTS config blobs (accepts stringified JSON or objects)
export const parseComponentEndpoints = (raw: unknown): ComponentEndpoints | undefined => {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  let candidate = raw;
  if (typeof candidate === 'string') {
    try {
      candidate = JSON.parse(candidate);
    } catch {
      return undefined;
    }
  }
  if (!isRecord(candidate)) {
    return undefined;
  }
  const internal = coerceEndpointSet(candidate.internal);
  const external = coerceEndpointSet(candidate.external);
  if (!internal && !external) {
    return undefined;
  }
  const endpoints: ComponentEndpoints = {};
  if (internal) {
    endpoints.internal = internal;
  }
  if (external) {
    endpoints.external = external;
  }
  return endpoints;
};

/**
 * @intent Returns the preferred internal endpoint for a component. Defaults to the `default`
 * entry, falling back to the first endpoint tagged `role === "primary"` or the first entry.
 */
export const getPrimaryInternalEndpoint = (
  endpoints?: ComponentEndpoints,
): EndpointDescriptor | undefined => {
  const internal = endpoints?.internal;
  if (!internal) {
    return undefined;
  }
  if (internal.default) {
    return internal.default;
  }
  if (!internal.endpoints?.length) {
    return undefined;
  }
  return internal.endpoints.find((endpoint) => endpoint.role === 'primary') ?? internal.endpoints[0];
};

/**
 * @intent Collect external origins tagged with the specified labels (default ["cors"])
 * and return formatted `protocol://host[:port]` strings for CORS allow-lists.
 */
export const collectTaggedOrigins = (
  endpoints?: ComponentEndpoints,
  tags: string | string[] = ['cors'],
): string[] => {
  const targetTags = normalizeToSet(tags);
  if (!endpoints?.external?.endpoints?.length || targetTags.size === 0) {
    return [];
  }
  return endpoints.external.endpoints
    .filter((endpoint) =>
      (endpoint.tags ?? []).some((tag) => targetTags.has(tag.toLowerCase())),
    )
    .map((endpoint) => buildOrigin(endpoint))
    .filter((value): value is string => Boolean(value));
};

const buildOrigin = (endpoint: EndpointDescriptor, fallbackProtocol = 'https'): string | undefined => {
  const protocol = endpoint.protocol ?? fallbackProtocol;
  if (!endpoint.host) {
    return undefined;
  }
  const needsPort = endpoint.port && ![80, 443].includes(endpoint.port);
  const hostWithPort = needsPort ? `${endpoint.host}:${endpoint.port}` : endpoint.host;
  return `${protocol}://${hostWithPort}`;
};

const normalizeToSet = (tags: string | string[]): Set<string> => {
  const array = Array.isArray(tags) ? tags : [tags];
  return new Set(array.filter(Boolean).map((tag) => tag.toLowerCase()));
};

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null;
};

const coerceEndpointSet = (value: unknown): EndpointSet | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }
  const result: EndpointSet = {};
  if (typeof value.hostnamePattern === 'string') {
    result.hostnamePattern = value.hostnamePattern;
  }
  const defaultEndpoint = coerceEndpointDescriptor(value.default);
  if (defaultEndpoint) {
    result.default = defaultEndpoint;
  }
  const endpoints = Array.isArray(value.endpoints)
    ? value.endpoints
        .map((entry) => coerceEndpointDescriptor(entry))
        .filter((entry): entry is EndpointDescriptor => Boolean(entry))
    : undefined;
  if (endpoints && endpoints.length > 0) {
    result.endpoints = endpoints;
  }
  if (!result.hostnamePattern && !result.default && !result.endpoints) {
    return undefined;
  }
  return result;
};

const coerceEndpointDescriptor = (value: unknown): EndpointDescriptor | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }
  const descriptor: EndpointDescriptor = {};
  if (typeof value.host === 'string') {
    descriptor.host = value.host;
  }
  if (typeof value.port === 'number') {
    descriptor.port = value.port;
  }
  if (typeof value.protocol === 'string') {
    descriptor.protocol = value.protocol;
  }
  if (typeof value.role === 'string') {
    descriptor.role = value.role;
  }
  if (Array.isArray(value.tags)) {
    const tags = value.tags.filter((tag): tag is string => typeof tag === 'string');
    if (tags.length > 0) {
      descriptor.tags = tags;
    }
  }
  if (!descriptor.host && !descriptor.port && !descriptor.protocol && !descriptor.role && !descriptor.tags) {
    return undefined;
  }
  return descriptor;
};

export type { ComponentEndpoints, EndpointDescriptor, EndpointSet } from './types';

