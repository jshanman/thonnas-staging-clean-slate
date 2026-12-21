import * as fs from 'fs-extra';
import * as path from 'path';
import { discoverComponents } from '../discovery';
import { Logger } from '../logger';
import { LocalInstanceComponent, MergedPortEntry, PortManifest, PortManifestEntry } from './types';

/**
 * Find components that opted into the Local Instance Contract by composing the shared discovery.
 *
 * @usecase LocalInstanceIsolation
 */
export async function discoverLocalInstanceComponents(
  projectRoot: string,
): Promise<LocalInstanceComponent[]> {
  const components = await discoverComponents(projectRoot);
  const result: LocalInstanceComponent[] = [];
  for (const comp of components) {
    const decl = comp.package?.thonnas?.local_instance;
    if (!decl) continue;
    result.push({
      componentKey: path.basename(comp.path),
      path: comp.path,
      statusHook: decl.status_hook ? path.join(comp.path, decl.status_hook) : undefined,
      portManifest: decl.port_manifest ? path.join(comp.path, decl.port_manifest) : undefined,
      footprintMb: decl.footprint_mb,
    });
  }
  return result;
}

const MANIFEST_SCHEMA_VERSION = 1;
const KEY_PATTERN = /^[A-Z][A-Z0-9_]*$/;
const IPV4_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
export const DEFAULT_BIND = '0.0.0.0';

// Each problem is reported once per process; every command asks again for each component script
const warned = new Set<string>();

/**
 * @usecase LocalInstanceIsolation
 */
// @intent Forget which manifest problems were already reported; tests only
export function resetManifestWarnings(): void {
  warned.clear();
}

function warnOnce(id: string, message: string): void {
  if (warned.has(id)) return;
  warned.add(id);
  Logger.warn(message);
}

function isIpv4(value: string): boolean {
  const m = IPV4_PATTERN.exec(value);
  return !!m && m.slice(1).every((part) => Number(part) <= 255);
}

// @intent Validate one raw entry; returns a reason when it is unusable
function checkEntry(raw: unknown): { entry?: MergedPortEntry; reason?: string } {
  const e = raw as Partial<PortManifestEntry> | null;
  if (!e || typeof e !== 'object') return { reason: 'an entry is not an object' };
  if (typeof e.key !== 'string' || !KEY_PATTERN.test(e.key)) {
    return { reason: `key ${JSON.stringify(e.key)} must be an upper-case env var name` };
  }
  if (!Number.isInteger(e.default) || (e.default as number) < 1 || (e.default as number) > 65535) {
    return { reason: `${e.key}: default must be a port from 1 to 65535` };
  }
  if (e.bind !== undefined && (typeof e.bind !== 'string' || !isIpv4(e.bind))) {
    return { reason: `${e.key}: bind must be an IPv4 address` };
  }
  if (e.remappable !== undefined && typeof e.remappable !== 'boolean') {
    return { reason: `${e.key}: remappable must be true or false` };
  }
  return {
    entry: {
      key: e.key,
      default: e.default as number,
      bind: e.bind ?? DEFAULT_BIND,
      label: typeof e.label === 'string' ? e.label : undefined,
      remappable: e.remappable !== false,
      component: '',
    },
  };
}

/**
 * Read and validate a component's port manifest. A missing, unreadable or invalid file warns once and
 * returns null, so one broken component never stops allocation for the others.
 *
 * @usecase LocalInstanceIsolation
 */
// @intent Turn a component's host-ports.json into validated entries without ever failing the caller
export async function readPortManifest(component: LocalInstanceComponent): Promise<MergedPortEntry[] | null> {
  const file = component.portManifest;
  if (!file) return null;
  const skip = (reason: string): null => {
    warnOnce(
      `manifest:${file}`,
      `Skipping the port manifest of ${component.componentKey} (${file}): ${reason}. ` +
        `Its host ports will not be allocated until the file is fixed (run the component build to regenerate it).`,
    );
    return null;
  };
  let parsed: PortManifest;
  try {
    if (!(await fs.pathExists(file))) return skip('the file does not exist');
    parsed = JSON.parse(await fs.readFile(file, 'utf8')) as PortManifest;
  } catch (error) {
    return skip(`it could not be read (${(error as Error).message})`);
  }
  if (!parsed || parsed.schema_version !== MANIFEST_SCHEMA_VERSION || !Array.isArray(parsed.ports)) {
    return skip(`expected schema_version ${MANIFEST_SCHEMA_VERSION} and a "ports" array`);
  }
  const seen = new Set<string>();
  const entries: MergedPortEntry[] = [];
  for (const raw of parsed.ports) {
    const { entry, reason } = checkEntry(raw);
    if (!entry) return skip(reason ?? 'an entry is invalid');
    if (seen.has(entry.key)) return skip(`key ${entry.key} is listed twice`);
    seen.add(entry.key);
    entries.push({ ...entry, component: component.componentKey });
  }
  return entries;
}

/**
 * Combine the entries of every component. The same key with the same default from two components is one
 * entry; the same key with different defaults keeps the first and warns.
 *
 * @usecase LocalInstanceIsolation
 */
// @intent One list of ports to allocate across all opted-in components
export function mergeManifests(lists: MergedPortEntry[][]): MergedPortEntry[] {
  const byKey = new Map<string, MergedPortEntry>();
  for (const entry of lists.flat()) {
    const existing = byKey.get(entry.key);
    if (!existing) {
      byKey.set(entry.key, entry);
      continue;
    }
    if (existing.default !== entry.default) {
      warnOnce(
        `conflict:${entry.key}:${entry.component}`,
        `${entry.component} and ${existing.component} both declare ${entry.key} with different defaults ` +
          `(${entry.default} and ${existing.default}); using ${existing.component}'s.`,
      );
    }
  }
  return [...byKey.values()];
}

