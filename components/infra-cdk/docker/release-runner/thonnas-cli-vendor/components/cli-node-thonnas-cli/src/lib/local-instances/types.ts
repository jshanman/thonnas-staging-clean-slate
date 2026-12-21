/**
 * Types for the machine-wide local instance registry (FEAT-016).
 *
 * An "instance" is one checkout of a Thonnas project running its local stack. The registry lives
 * outside any project (under the thonnas home directory) so parallel worktrees and different
 * projects on one machine can see each other.
 *
 * @usecase LocalInstanceIsolation
 */

export const REGISTRY_SCHEMA_VERSION = 1;

/** How a caller wants the instance resolved: register if needed, or only look up. */
export type ResolveMode = 'allocate' | 'read';

/** Result of a component's status hook for one (instance name, project root) pair. */
export type HookStatus = 'free' | 'mine' | 'occupied';

// @intent One registered checkout; ports/bind are filled by the port allocator (Phase 2)
export interface InstanceRecord {
  /** Docker-safe instance name (compose project, network and volume prefix). */
  instance: string;
  /** Project name at registration time (informational; deploy naming never uses the instance). */
  project: string;
  /** True for the instance that owns the plain project name and default ports. */
  primary: boolean;
  /** 0 for the primary, then 1, 2... per project. */
  ordinal: number;
  createdAt: string;
  lastUsedAt: string;
  /** Host port reservations keyed by env var name. Empty until Phase 2. */
  ports: Record<string, number>;
  /** Bind address per port key, copied from the component's port manifest. */
  bind: Record<string, string>;
  /** Manifest default per port key at allocation time; lets read-only callers export only what differs. */
  defaults?: Record<string, number>;
}

// @intent The whole registry file; keyed by normalized real project root
export interface InstanceRegistry {
  schema_version: number;
  instances: Record<string, InstanceRecord>;
}

// @intent What callers get back after resolving a checkout's instance
export interface ResolvedInstance {
  instance: string;
  primary: boolean;
  /** Normalized real project root the instance belongs to. */
  root: string;
  /** False when the name came from an explicit override that was not written to the registry. */
  registered: boolean;
  /** Allocated host ports by env var name (empty when no component declares a port manifest). */
  ports?: Record<string, number>;
  /** Manifest defaults by env var name, so callers can tell which ports moved. */
  portDefaults?: Record<string, number>;
  /** Ports this call reserved that the record did not hold before (env var name to port); empty when nothing is new. */
  newPorts?: Record<string, number>;
}

// @intent One host port a component publishes, as declared in its port manifest
export interface PortManifestEntry {
  /** Env var the component reads for this port (for example `API_HOST_PORT`). */
  key: string;
  default: number;
  /** Interface the port binds to; defaults to all interfaces. */
  bind?: string;
  label?: string;
  /** False for a literal port that cannot be changed by an env var. */
  remappable?: boolean;
}

// @intent The file a component writes to declare its published host ports
export interface PortManifest {
  schema_version: number;
  ports: PortManifestEntry[];
}

// @intent A manifest entry after validation and merging, with defaults filled in and the owning component
export interface MergedPortEntry {
  key: string;
  default: number;
  bind: string;
  label?: string;
  remappable: boolean;
  component: string;
}

/** Inclusive host port range the allocator draws from. */
export interface PortRange {
  start: number;
  end: number;
}

/** Components that opted into the Local Instance Contract (`thonnas.local_instance`). */
export interface LocalInstanceComponent {
  componentKey: string;
  /** Absolute component directory. */
  path: string;
  /** Absolute path of the optional status hook script. */
  statusHook?: string;
  /** Absolute path of the optional port manifest. */
  portManifest?: string;
  footprintMb?: number;
}

