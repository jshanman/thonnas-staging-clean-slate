// @intent Local type definitions for endpoint helpers (mirrors infra-cdk/src/types.ts to avoid cross-component imports)

export interface EndpointDescriptor {
  host?: string;
  port?: number;
  protocol?: string;
  role?: string;
  tags?: string[];
  url?: string;
}

export interface EndpointSet {
  hostnamePattern?: string;
  default?: EndpointDescriptor;
  endpoints?: EndpointDescriptor[];
}

export interface ComponentEndpoints {
  internal?: EndpointSet;
  external?: EndpointSet;
}




