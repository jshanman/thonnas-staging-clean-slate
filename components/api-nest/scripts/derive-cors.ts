type EndpointDescriptor = {
  host?: string;
  port?: number;
  protocol?: string;
  tags?: string[];
};

type EndpointSet = {
  default?: EndpointDescriptor;
  endpoints?: EndpointDescriptor[];
};

type ComponentEndpoints = {
  internal?: EndpointSet;
  external?: EndpointSet;
};

type ComponentRegistryEntry = {
  endpoints?: ComponentEndpoints;
};

type DerivationContext = {
  component: string;
  env: string;
  rootDomain: string;
  endpoints?: ComponentEndpoints;
  allComponents: Record<string, ComponentRegistryEntry>;
  options?: {
    tags?: string[];
  };
};

type DerivationResult = {
  value: string;
  path?: string;
  type?: 'config' | 'secret';
};

const formatOrigin = (endpoint: EndpointDescriptor | undefined): string | undefined => {
  if (!endpoint?.host) {
    return undefined;
  }
  const protocol = endpoint.protocol ?? 'https';
  const port = endpoint.port;
  const needsPort = port !== undefined && ![80, 443].includes(port);
  const hostWithPort = needsPort ? `${endpoint.host}:${port}` : endpoint.host;
  return `${protocol}://${hostWithPort}`;
};

export const derive = (context: DerivationContext): DerivationResult => {
  const tags = context.options?.tags ?? ['cors'];
  const normalizedTags = new Set(tags.map((tag) => tag.toLowerCase()));
  const origins = new Set<string>();

  const consider = (endpoint?: EndpointDescriptor) => {
    if (!endpoint) return;
    const endpointTags = endpoint.tags?.map((tag) => tag.toLowerCase()) ?? [];
    if (!endpointTags.some((tag) => normalizedTags.has(tag))) {
      return;
    }
    const origin = formatOrigin(endpoint);
    if (origin) {
      origins.add(origin);
    }
  };

  Object.values(context.allComponents).forEach((entry) => {
    const external = entry.endpoints?.external;
    if (external?.default) {
      consider(external.default);
    }
    external?.endpoints?.forEach(consider);
  });

  return {
    value: Array.from(origins).join(','),
  };
};


