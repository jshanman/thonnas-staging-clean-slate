// @intent Extract compose discovery and validation logic for testability; used by e2e-build

export interface DiscoveryEntry {
  componentKey: string;
  /** componentKey::alias, or bare componentKey when unaliased -- matches thonnas-cli's own identity. */
  instanceKey?: string;
  composePath: string;
  relativePath: string;
}

/**
 * FEAT-011: resolve the alias-safe service name for an entry. Prefers the graph-provided map
 * (the actual, alias-resolved identity the compose fragment was rendered with); falls back to
 * the declared host (thonnas-infra.json's internal.default.host, which may itself already be a
 * legitimate custom value) and only then to the bare componentKey -- preserving the original
 * fallback chain for callers/tests that don't pass a map at all.
 */
function resolveServiceName(
  entry: DiscoveryEntry,
  declaredHost: string | undefined,
  serviceNameByInstanceKey?: Map<string, string>,
): string {
  const fallback = declaredHost ?? entry.componentKey;
  if (!serviceNameByInstanceKey || !entry.instanceKey) return fallback;
  return serviceNameByInstanceKey.get(entry.instanceKey) ?? fallback;
}

export interface RuntimeStrategy {
  key?: string;
  ports?: number[];
}

export interface EndpointDescriptor {
  host?: string;
  port?: number;
  protocol?: string;
}

export interface EndpointSet {
  default?: EndpointDescriptor;
  endpoints?: EndpointDescriptor[];
  hostnamePattern?: string;
  /** Role-keyed endpoints (e.g. primary, dashboard) from normalizeComponentInfra; one published service per role for Route53. */
  roleKeyed?: Record<string, EndpointDescriptor>;
}

export interface ComponentInfraBlock {
  // @intent Strategy name varies by component (runtime, dashboard, collector, cache, document-store, ...);
  // find the entry whose `key` matches, don't assume the name is always "runtime".
  strategies?: Record<string, RuntimeStrategy>;
  endpoints?: {
    internal?: EndpointSet;
    external?: EndpointSet;
  };
}

export interface ComponentInfra {
  default?: ComponentInfraBlock;
  // @intent Populated by normalizeComponentInfra, which merges top-level env-sibling blocks
  // (e.g. "beta": {...}) into this map so both infra-docker and infra-cdk read the same file the same way.
  environments?: Record<string, ComponentInfraBlock>;
}

export interface PublishedService {
  name: string;
  port: number;
  protocol: string;
  hostnamePattern: string;
}

/** @intent Parse service names from docker-compose YAML services block */
export function extractServiceNames(content: string): string[] {
  const lines = content.split(/\r?\n/);
  let inServices = false;
  let baseIndent = 0;
  const names: string[] = [];
  for (const line of lines) {
    if (!inServices) {
      const m = line.match(/^(\s*)services:\s*$/);
      if (m) {
        inServices = true;
        baseIndent = m[1].length;
      }
      continue;
    }
    if (/^\s*$/.test(line) || /^\s*#/.test(line)) continue;
    const indent = line.search(/\S/);
    if (indent <= baseIndent) break;
    const sm = line.match(new RegExp(`^\\s{${baseIndent + 2}}([A-Za-z0-9._-]+):\\s*$`));
    if (sm) names.push(sm[1]);
  }
  return names;
}

function isTemplateHost(host: string | undefined): boolean {
  return typeof host === 'string' && (host.includes('{env}') || host.includes('{rootDomain}'));
}

/** @intent Build published services from components with external endpoint; port/protocol from external (e.g. 443/https), name from internal for routing. SG and Route53 use these; nginx upstream uses internal from routes. When external.roleKeyed exists (e.g. primary + dashboard), emit one service per role so Route53 gets an A record per hostname.
 * @intent compose-host is env-agnostic by design: infra-docker owns "run everything as one docker-compose
 * stack," whether the host is this local machine (development) or an EC2 instance infra-cdk provisions
 * (beta). Resolve the given env's strategies (falling back to `default` when no env-specific override
 * exists, matching infra-cdk's own resolution), and look for `infra.container.compose-host` there --
 * NOT `infra.container.simple-vm`, which is a distinct, deliberately-chosen single-dedicated-EC2 runtime
 * with its own separate release path, not part of the shared compose-host stack. */
export function buildPublishedServices(
  entries: DiscoveryEntry[],
  infraByKey: Map<string, ComponentInfra>,
  env: string,
  serviceNameByInstanceKey?: Map<string, string>,
): PublishedService[] {
  const out: PublishedService[] = [];
  for (const entry of entries) {
    const infra = infraByKey.get(entry.componentKey);
    const envBlock: ComponentInfraBlock | undefined = infra?.environments?.[env];
    const def: ComponentInfraBlock | undefined =
      envBlock?.strategies || envBlock?.endpoints ? envBlock : infra?.default;
    const strategies = def?.strategies;
    const composeHostStrategy = strategies
      ? Object.values(strategies).find((s) => s?.key === 'infra.container.compose-host')
      : undefined;
    // @intent Internal hostname/port is env-invariant (the docker-network address never changes),
    // so it normally lives only in `default`, not repeated in every env override. Fall back to it.
    const internal = def?.endpoints?.internal ?? infra?.default?.endpoints?.internal;
    const external = def?.endpoints?.external ?? infra?.default?.endpoints?.external;
    if (!composeHostStrategy || !internal?.default) continue;

    const resolvedName = resolveServiceName(entry, internal.default?.host, serviceNameByInstanceKey);
    const internalRoleKeyed = internal?.roleKeyed;
    const externalRoleKeyed = external?.roleKeyed;

    if (externalRoleKeyed && internalRoleKeyed && Object.keys(externalRoleKeyed).length > 0) {
      const primaryExtHost = external.default?.host ?? externalRoleKeyed.primary?.host ?? externalRoleKeyed.default?.host;
      for (const role of Object.keys(externalRoleKeyed)) {
        const extEp = externalRoleKeyed[role];
        if (!extEp?.host || extEp.port == null || !isTemplateHost(extEp.host)) continue;
        if (extEp.host === primaryExtHost && role !== 'primary' && role !== 'default') continue;
        const protocol = extEp.protocol === 'https' ? 'https' : 'http';
        // @intent FEAT-011: name is the internal upstream/service identity -- must be the graph-resolved,
        // alias-safe name (not internal.default.host, which may be a literal componentKey or an
        // unresolved {componentHost} token), same identity the compose fragment was actually rendered with.
        const serviceName = role === 'primary' || role === 'default' ? resolvedName : `${resolvedName}-${role}`;
        out.push({
          name: serviceName,
          port: extEp.port,
          protocol,
          hostnamePattern: extEp.host,
        });
      }
      continue;
    }

    const defaultEp = external?.default ?? external?.endpoints?.[0];
    if (!defaultEp || defaultEp.port == null) continue;
    const port = defaultEp.port;
    const protocol = defaultEp.protocol ?? 'https';
    if (port == null) continue;
    const primaryHost = defaultEp.host;
    const isTemplate = isTemplateHost(primaryHost);
    // @intent FEAT-011: the fallback pattern must be alias-qualified too -- two aliased instances both
    // externally published can't share the same public hostname, any more than they can share a service name.
    const hostnamePattern = external?.hostnamePattern ?? (isTemplate ? primaryHost! : `{env}.${resolvedName}.{rootDomain}`);
    out.push({
      name: resolvedName,
      port,
      protocol,
      hostnamePattern,
    });
  }
  return out;
}

/** One host port a compose file publishes, as read from a `ports:` list item. */
export interface PublishedPort {
  /** Env var in `${VAR:-default}`, or null for a literal host port. */
  envVar: string | null;
  defaultHostPort: number;
  /** Interface in `"127.0.0.1:..."`, or null when the port binds on all interfaces. */
  bind: string | null;
  containerPort: number;
  protocol: string | null;
  line: number;
}

// "[ip:]${VAR:-123}:456[/tcp]" or "[ip:]123:456[/tcp]", quoted with ' or " or not at all
const PORT_ITEM =
  /^\s*-\s*(["']?)(?:(\d{1,3}(?:\.\d{1,3}){3}):)?(?:\$\{([^}:]+):-(\d+)\}|(\d+)):(\d+)(?:\/(tcp|udp))?\1\s*(?:#.*)?$/;

/**
 * @intent Read every host port a compose file publishes in the short `ports:` syntax: env var (or literal),
 * default host port, bind address, container port and protocol. FEAT-016 uses it to write the port manifest.
 */
export function extractPublishedPorts(content: string): PublishedPort[] {
  const results: PublishedPort[] = [];
  content.split(/\r?\n/).forEach((line, index) => {
    const m = PORT_ITEM.exec(line);
    if (!m) return;
    const envVar = m[3] ?? null;
    results.push({
      envVar,
      defaultHostPort: parseInt(m[4] ?? m[5], 10),
      bind: m[2] ?? null,
      containerPort: parseInt(m[6], 10),
      protocol: m[7] ?? null,
      line: index + 1,
    });
  });
  return results;
}

/** @intent Parse port mappings from compose content; extracts env var and default host port for conflict detection */
export function extractHostPortMappings(content: string): { envVar: string | null; defaultHostPort: number }[] {
  return extractPublishedPorts(content).map(({ envVar, defaultHostPort }) => ({ envVar, defaultHostPort }));
}

/**
 * @intent Find `ports:` items the scanner cannot read: ranges, the long syntax with `published:`, or odd
 * spellings. The CLI cannot allocate a port it does not know about, so these are reported (not fatal).
 * Container-only ports (`- "80"`) publish no fixed host port and are ignored.
 */
export function findUnreadablePortLines(content: string): { line: number; text: string }[] {
  const lines = content.split(/\r?\n/);
  const found: { line: number; text: string }[] = [];
  let portsIndent = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const header = /^(\s*)ports:\s*(?:#.*)?$/.exec(line);
    if (header) {
      portsIndent = header[1].length;
      continue;
    }
    if (portsIndent < 0) continue;
    const text = line.trim();
    if (!text || text.startsWith('#')) continue;
    const indent = line.length - line.trimStart().length;
    if (indent < portsIndent || (indent === portsIndent && !text.startsWith('-'))) {
      portsIndent = -1;
      continue;
    }
    if (!text.startsWith('-') || PORT_ITEM.test(line)) continue;
    const item = text.slice(1).trim().replace(/\s+#.*$/, '').replace(/^["']|["']$/g, '');
    if (/^\d+(-\d+)?(\/(tcp|udp))?$/.test(item)) continue;
    if (/^(target|published|mode|protocol|host_ip|name)\s*:/.test(item)) {
      // long syntax: only a block that sets `published` publishes a fixed host port
      let block = item;
      const dashIndent = indent;
      for (let j = i + 1; j < lines.length; j++) {
        const next = lines[j];
        const nextIndent = next.length - next.trimStart().length;
        if (next.trim() && nextIndent <= dashIndent) break;
        block += `\n${next}`;
      }
      if (!/\bpublished\s*:/.test(block)) continue;
    }
    found.push({ line: i + 1, text });
  }
  return found;
}

// FEAT-016: the port manifest a component writes for the thonnas CLI (see thonnas-port-manifest.schema.json)
export interface HostPortManifestEntry {
  key: string;
  default: number;
  bind?: string;
  label?: string;
  remappable?: boolean;
}

export interface HostPortManifest {
  schema_version: 1;
  ports: HostPortManifestEntry[];
}

export interface PortSource {
  componentKey: string;
  composePath: string;
}

const MANIFEST_KEY = /^[A-Z][A-Z0-9_]*$/;

function literalKey(componentKey: string, port: number): string {
  const slug = componentKey.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return `LITERAL_${slug || 'COMPONENT'}_${port}`;
}

/**
 * @intent Build the port manifest from the compose files that will run: one entry per `${VAR:-default}`
 * host port (bind kept), literal ports flagged `remappable: false`, the same key and default merged, and a
 * warning (first one wins) when one key has two defaults. Also returns warnings for ports it cannot read.
 * It never throws for the content of a compose file, so it cannot break a build that worked before.
 */
export async function buildPortManifest(
  sources: PortSource[],
  readFile: (filePath: string) => Promise<string>,
  extraEntries: HostPortManifestEntry[] = [],
): Promise<{ manifest: HostPortManifest; warnings: string[] }> {
  const warnings: string[] = [];
  const byKey = new Map<string, HostPortManifestEntry>();
  const add = (entry: HostPortManifestEntry): void => {
    const existing = byKey.get(entry.key);
    if (!existing) {
      byKey.set(entry.key, entry);
      return;
    }
    if (existing.default !== entry.default) {
      // The manifest is advisory: a project that built before must keep building, so warn and keep the first
      warnings.push(
        `${entry.key} has default ${existing.default} (${existing.label}) and ${entry.default} (${entry.label}); ` +
          `the manifest lists ${existing.default}. Use distinct env vars or the same default.`,
      );
      return;
    }
    if ((existing.bind ?? '0.0.0.0') !== (entry.bind ?? '0.0.0.0')) {
      warnings.push(`${entry.key} is published on different interfaces by ${existing.label} and ${entry.label}; using the first.`);
    }
  };

  for (const source of sources) {
    const content = await readFile(source.composePath);
    for (const port of extractPublishedPorts(content)) {
      const remappable = port.envVar !== null && MANIFEST_KEY.test(port.envVar);
      if (port.envVar !== null && !remappable) {
        warnings.push(
          `${source.componentKey}: env var "${port.envVar}" (${source.composePath}:${port.line}) is not an upper-case name, so its port ${port.defaultHostPort} is listed as not remappable.`,
        );
      }
      const entry: HostPortManifestEntry = {
        key: remappable ? (port.envVar as string) : literalKey(source.componentKey, port.defaultHostPort),
        default: port.defaultHostPort,
        label: source.componentKey,
      };
      if (port.bind) entry.bind = port.bind;
      if (!remappable) entry.remappable = false;
      add(entry);
    }
    for (const bad of findUnreadablePortLines(content)) {
      warnings.push(
        `${source.componentKey}: cannot read the port entry "${bad.text}" (${source.composePath}:${bad.line}); ` +
          'it will not be allocated per checkout. Use the short form "${VAR:-port}:container".',
      );
    }
  }
  for (const entry of extraEntries) add(entry);
  const ports = [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key));
  return { manifest: { schema_version: 1, ports }, warnings };
}

/**
 * @intent Find service-level `container_name:` lines with a literal value. A fixed container name can only
 * exist once on a Docker host, so a second checkout of the same project (FEAT-016) cannot start. Names
 * built from an environment variable (`${...}`) are allowed; commented lines are ignored.
 */
export function findLiteralContainerNames(content: string): { line: number; name: string }[] {
  const found: { line: number; name: string }[] = [];
  const re = /^\s*container_name:\s*["']?([^"'#\s]+)["']?\s*(?:#.*)?$/;
  content.split(/\r?\n/).forEach((text, index) => {
    const match = text.match(re);
    if (match && !match[1].includes('${')) found.push({ line: index + 1, name: match[1] });
  });
  return found;
}

/**
 * @intent Warn (never fail) about fixed container names: packages that already ship one keep working for a
 * single checkout, and the warning tells their authors what to change before parallel checkouts can run.
 */
export async function validateContainerNames(
  entries: DiscoveryEntry[],
  readFile: (filePath: string) => Promise<string>,
  warn: (message: string) => void = (m) => console.warn(m),
): Promise<void> {
  for (const entry of entries) {
    const content = await readFile(entry.composePath);
    for (const { line, name } of findLiteralContainerNames(content)) {
      warn(
        `[infra-docker] ${entry.componentKey}: ${entry.composePath}:${line} sets container_name "${name}". ` +
          'A fixed container name stops a second checkout of this project from starting; remove it ' +
          '(add a network alias if other services reach it by that name).',
      );
    }
  }
}

/**
 * @intent FEAT-016 Phase 6: names of the top-level `volumes:` block of a compose file. Compose scopes volumes by
 * project, so two installs that declare the same name share one volume.
 */
export function findTopLevelVolumeNames(content: string): { name: string; line: number }[] {
  const lines = content.split(/\r?\n/);
  const start = lines.findIndex((l) => /^volumes:\s*(?:#.*)?$/.test(l));
  if (start === -1) return [];
  const found: { name: string; line: number }[] = [];
  for (let i = start + 1; i < lines.length; i++) {
    const text = lines[i];
    if (text.trim() === '' || text.trim().startsWith('#')) continue;
    if (!/^\s/.test(text)) break; // next top-level key
    const m = /^ {2}(["']?)([^\s:"']+)\1\s*:/.exec(text);
    if (m) found.push({ name: m[2], line: i + 1 });
  }
  return found;
}

/** One rendered compose file of an install (main, override or devtools). */
export interface InstallFile {
  kind: 'main' | 'override' | 'devtools';
  path: string;
  content: string;
}

/** Everything the repeated-install checks need to know about one install. */
export interface InstallFragments {
  instanceKey: string;
  componentKey: string;
  alias?: string;
  /** Variables this install had renamed (the derived names) */
  derivedVars: string[];
  /** Host ports the infra graph assigned to this install's endpoints; a `{hostPort:<endpoint>}` token renders to one of them */
  graphHostPorts?: number[];
  files: InstallFile[];
}

/**
 * @intent FEAT-016 Phase 6: the build-time checks for a component installed more than once, run on the rendered
 * fragments so they see what Compose will see. Returns every problem (the caller prints them and fails the build).
 * A component installed once is not checked here: it keeps today's warnings, so a project that built before keeps
 * building. Checks: a literal host port or a port the scanner cannot read (the CLI cannot move it), a fixed
 * container name (only one can exist), a named volume two installs would share, a derived variable another
 * install also declares, and one default host port used by two different variables.
 */
export function checkRepeatedInstalls(
  installs: InstallFragments[],
  proxy: { key: string; default: number },
): string[] {
  const errors: string[] = [];
  const perComponent = new Map<string, number>();
  for (const i of installs) perComponent.set(i.componentKey, (perComponent.get(i.componentKey) ?? 0) + 1);
  const isRepeated = (i: InstallFragments): boolean => (perComponent.get(i.componentKey) ?? 0) > 1;
  const repeated = installs.filter(isRepeated);
  const where = (i: InstallFragments, f: InstallFile, line: number): string => `${i.instanceKey} (${f.path}:${line})`;

  for (const install of repeated) {
    for (const file of install.files) {
      for (const p of extractPublishedPorts(file.content)) {
        if (p.envVar !== null) continue;
        // a `{hostPort:<endpoint>}` token renders to the number the graph gave this install: distinct per install, and
        // not movable per checkout (the documented token-port limit), so it is not an error here
        if (install.graphHostPorts?.includes(p.defaultHostPort)) continue;
        errors.push(
          `${where(install, file, p.line)} publishes the fixed host port ${p.defaultHostPort}, which a second install of ` +
            `"${install.componentKey}" cannot share and the allocator cannot move. Write it as "\${VAR:-${p.defaultHostPort}}:${p.containerPort}".`,
        );
      }
      for (const bad of findUnreadablePortLines(file.content)) {
        errors.push(
          `${where(install, file, bad.line)} has the port entry "${bad.text}" that cannot be read, so it cannot get its own ` +
            'port per install. Use the short form "${VAR:-port}:container".',
        );
      }
      for (const c of findLiteralContainerNames(file.content)) {
        errors.push(
          `${where(install, file, c.line)} sets container_name "${c.name}"; "${install.componentKey}" is installed more ` +
            'than once and a container name can exist only once. Remove it (add a network alias if other services use that name).',
        );
      }
    }
  }

  const volumeOwners = new Map<string, Set<string>>();
  for (const install of repeated) {
    for (const file of install.files) {
      for (const v of findTopLevelVolumeNames(file.content)) {
        const key = `${install.componentKey}\u0000${v.name}`;
        const owners = volumeOwners.get(key) ?? new Set<string>();
        owners.add(install.instanceKey);
        volumeOwners.set(key, owners);
      }
    }
  }
  for (const [key, owners] of volumeOwners) {
    if (owners.size < 2) continue;
    const name = key.split('\u0000')[1];
    errors.push(
      `Installs ${[...owners].join(', ')} declare the same named volume "${name}"; Compose would give them one shared ` +
        'volume. Name it with the install, for example "{serviceName}-data".',
    );
  }

  const declaredBy = new Map<string, Set<string>>();
  for (const install of installs) {
    for (const file of install.files) {
      for (const p of extractPublishedPorts(file.content)) {
        if (p.envVar === null) continue;
        const set = declaredBy.get(p.envVar) ?? new Set<string>();
        set.add(install.instanceKey);
        declaredBy.set(p.envVar, set);
      }
    }
  }
  for (const install of installs) {
    for (const v of install.derivedVars) {
      const others = [...(declaredBy.get(v) ?? [])].filter((k) => k !== install.instanceKey);
      if (others.length > 0) {
        errors.push(
          `The variable ${v} derived for install ${install.instanceKey} is also used by ${others.join(', ')}. ` +
            'Give one of the installs a different alias.',
        );
      }
    }
  }

  type Claim = { id: string; label: string };
  const byPort = new Map<number, Map<string, Claim>>();
  const claim = (port: number, id: string, label: string): void => {
    const m = byPort.get(port) ?? new Map<string, Claim>();
    if (!m.has(id)) m.set(id, { id, label });
    byPort.set(port, m);
  };
  claim(proxy.default, `proxy|${proxy.key}`, `the reverse proxy (${proxy.key})`);
  for (const install of installs) {
    for (const file of install.files) {
      for (const p of extractPublishedPorts(file.content)) {
        const key = p.envVar ?? `fixed-${p.defaultHostPort}`;
        claim(p.defaultHostPort, `${install.instanceKey}|${key}`, `${install.instanceKey} (${key})`);
      }
    }
  }
  const repeatedKeys = new Set(repeated.map((i) => i.instanceKey));
  for (const [port, claims] of byPort) {
    if (claims.size < 2) continue;
    if (![...claims.keys()].some((id) => repeatedKeys.has(id.split('|')[0]))) continue;
    errors.push(
      `Default host port ${port} is used by ${[...claims.values()].map((c) => c.label).join(' and ')}. ` +
        'If the infra graph is out of date, rerun "thonnas infra graph --env <env>" and build again.',
    );
  }
  return errors;
}

/** @intent Fail when two components use the same default host port (env var refs enable conflict detection) */
export async function validateHostPortConflicts(
  entries: DiscoveryEntry[],
  readFile: (filePath: string) => Promise<string>,
): Promise<void> {
  const byPort = new Map<number, { componentKey: string; envVar: string | null }[]>();
  for (const entry of entries) {
    const content = await readFile(entry.composePath);
    const mappings = extractHostPortMappings(content);
    for (const { envVar, defaultHostPort } of mappings) {
      const list = byPort.get(defaultHostPort) ?? [];
      list.push({ componentKey: entry.componentKey, envVar });
      byPort.set(defaultHostPort, list);
    }
  }
  const conflicts: string[] = [];
  for (const [port, list] of byPort) {
    if (list.length <= 1) continue;
    const details = list.map((x) => (x.envVar ? `${x.componentKey} (${x.envVar})` : x.componentKey)).join(', ');
    conflicts.push(`Host port ${port}: ${details}`);
  }
  if (conflicts.length > 0) {
    throw new Error(
      'Host port conflict: multiple components use the same default host port. ' +
        'Set distinct env vars (e.g. API_NEST_DEBUG_PORT, API_NEST_THONNAS_MARKETPLACE_DEBUG_PORT) with different defaults in docker-compose.yml, or override in .env.\n' +
        'Conflicts:\n' +
        conflicts.map((c) => `  - ${c}`).join('\n'),
    );
  }
}

/** @intent Fail when two components use the same internal host+port (duplicate upstream); same port in different containers is allowed */
export function validatePublishedServicePortConflicts(
  entries: DiscoveryEntry[],
  infraByKey: Map<string, ComponentInfra>,
  env: string,
  serviceNameByInstanceKey?: Map<string, string>,
): void {
  const byUpstream = new Map<string, { componentKey: string; name: string }[]>();
  for (const entry of entries) {
    const infra = infraByKey.get(entry.componentKey);
    const envBlock: ComponentInfraBlock | undefined = infra?.environments?.[env];
    const def: ComponentInfraBlock | undefined =
      envBlock?.strategies || envBlock?.endpoints ? envBlock : infra?.default;
    const strategies = def?.strategies;
    const composeHostStrategy = strategies
      ? Object.values(strategies).find((s) => s?.key === 'infra.container.compose-host')
      : undefined;
    const internal = def?.endpoints?.internal ?? infra?.default?.endpoints?.internal;
    if (!composeHostStrategy || !internal?.default) continue;
    const port = internal.default.port ?? composeHostStrategy.ports?.[0];
    if (port == null) continue;
    // @intent FEAT-011: use the graph-resolved name -- two aliased instances sharing a container port
    // is fine (separate network namespaces); only a genuine name collision is a real upstream conflict.
    const name = resolveServiceName(entry, internal.default.host, serviceNameByInstanceKey);
    const key = `${name}:${port}`;
    const list = byUpstream.get(key) ?? [];
    list.push({ componentKey: entry.componentKey, name });
    byUpstream.set(key, list);
  }
  const conflicts: string[] = [];
  for (const [upstream, list] of byUpstream) {
    if (list.length <= 1) continue;
    const components = list.map((x) => `${x.componentKey} (service: ${x.name})`).join(', ');
    conflicts.push(`Upstream ${upstream}: ${components}`);
  }
  if (conflicts.length > 0) {
    throw new Error(
      'Published service conflict: duplicate upstream (host:port). Each component must have a unique internal default.\n' +
        "Fix by changing the port or host in one of the component's thonnas-infra.json (default.endpoints.internal).\n" +
        'Conflicts:\n' +
        conflicts.map((c) => `  - ${c}`).join('\n'),
    );
  }
}


