type EndpointDescriptor = {
  host?: string;
  port?: number;
  protocol?: string;
  role?: string;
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
    replicaSet?: string;
    roles?: string[];
    standalone?: boolean;
  };
};

type DerivationResult = {
  value: string;
  path?: string;
  type?: 'config' | 'secret';
};

export const derive = (context: DerivationContext): DerivationResult => {
  const internal = context.endpoints?.internal;
  const entries = internal?.endpoints ?? [];
  const roles = context.options?.roles ?? ['primary', 'replica'];
  const standalone = context.options?.standalone ?? context.env === 'development';

  const hosts = entries
    .filter((entry) => {
      if (!entry.host) return false;
      if (!roles.length) return true;
      const role = entry.role?.toLowerCase();
      return role ? roles.map((r) => r.toLowerCase()).includes(role) : true;
    })
    .map((entry) => {
      const host = entry.host!;
      const port = entry.port ?? 27017;
      return `${host}:${port}`;
    });

  const value = hosts.length
    ? standalone
      ? `mongodb://${hosts[0]}/`
      : `mongodb://${hosts.join(',')}/?replicaSet=${context.options?.replicaSet ?? 'rs0'}`
    : '';

  return {
    value,
  };
};


