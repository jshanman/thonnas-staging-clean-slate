// @intent FEAT-016 Phase 6: render every install's compose files (main, override, devtools) into
// generated/compose-fragments/, giving installs that carry a thonnas.alias their own host-port variables.
// Kept out of e2e-build.ts so it can be tested without running a whole build.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { extractPublishedPorts, type DiscoveryEntry, type InstallFragments } from './compose-discovery.js';
import {
  dependsOnServiceNames,
  deriveInstallPorts,
  matchEntriesToNodes,
  renderComposeFragment,
  stripTopLevelThonnasNetwork,
  type DerivedPort,
  type InfraGraph,
  type InfraGraphNode,
} from './graph-compose.js';

/** A discovered entry plus the directory of the original template (see e2e-build's RenderedEntry). */
export interface RenderedEntry extends DiscoveryEntry {
  instanceKey: string;
  templateDir: string;
}

/** Where renderInstalls writes and what it must keep free. */
export interface RenderLocations {
  generatedFragmentsDir: string;
  componentRoot: string;
  reverseProxyDefaultHostPort: number;
}

function toPosix(p: string): string {
  return p.split(path.sep).join('/');
}

/** @intent One fragment file name per install, so two installs of one component never share a file */
export function sanitizeFragmentName(instanceKey: string): string {
  return instanceKey.replace(/::/g, '-');
}

/** What renderInstalls hands back: the files to include and what the checks need. */
export interface RenderedInstalls {
  main: RenderedEntry[];
  override: RenderedEntry[];
  devtools: RenderedEntry[];
  fragments: InstallFragments[];
  /** One build line per derived host-port variable */
  derivedLines: string[];
}

/**
 * Render each discovered component's compose *template* against its graph node, writing the
 * result under generated/compose-fragments/ and returning entries pointing at those rendered
 * files instead of the original component-authored templates.
 *
 * @intent FEAT-016 Phase 6: an install with a thonnas.alias also gets its host-port variables renamed
 * (`<ALIAS>_<VAR>`) and given their own defaults, in the main, override and devtools files alike; override and
 * devtools files of an unaliased install are copied as before (network block stripped). Installs are processed in
 * install-name order, so the same project always gets the same defaults.
 */
export async function renderInstalls(
  mainEntries: DiscoveryEntry[],
  overrideEntries: DiscoveryEntry[],
  devtoolsEntries: DiscoveryEntry[],
  graph: InfraGraph,
  where: RenderLocations,
): Promise<RenderedInstalls> {
  const { generatedFragmentsDir, componentRoot, reverseProxyDefaultHostPort } = where;
  await fs.mkdir(generatedFragmentsDir, { recursive: true });
  const matched = matchEntriesToNodes(mainEntries, graph);
  const nodesByKey = new Map(graph.nodes.map((n) => [n.instanceKey, n]));
  // @intent Only components with a discovered docker-compose.yml (i.e. these entries) ever
  // render a real compose service; see dependsOnServiceNames for why edges to anything else
  // (e.g. infra-cdk, which has no compose template of its own) must not become depends_on:.
  // A template that names its own services (several services, none called {serviceName}) defines no service the graph can address, so edges
  // pointing at it are dropped too: depends_on on a service compose never defines is an invalid project.
  const containerizedInstanceKeys = new Set<string>();
  const templateByEntry = new Map<DiscoveryEntry, string>();
  for (const { entry, node } of matched) {
    const templateContent = await fs.readFile(entry.composePath, 'utf8');
    templateByEntry.set(entry, templateContent);
    const rendered = substituteTokens(templateContent.replace(/\r\n/g, '\n'), node);
    if (new RegExp(`^  ${node.serviceName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\s*$`, 'm').test(rendered)) containerizedInstanceKeys.add(entry.instanceKey);
  }

  interface Work {
    entry: DiscoveryEntry;
    kind: 'main' | 'override' | 'devtools';
    node?: InfraGraphNode;
    content: string;
  }
  const work: Work[] = [];
  for (const { entry, node } of matched) {
    const templateContent = templateByEntry.get(entry) as string;
    const dependsOn = dependsOnServiceNames(graph, node, containerizedInstanceKeys);
    work.push({ entry, kind: 'main', node, content: renderComposeFragment(templateContent, node, dependsOn) });
  }
  for (const [kind, list] of [
    ['override', overrideEntries],
    ['devtools', devtoolsEntries],
  ] as const) {
    for (const entry of list) {
      const node = nodesByKey.get(entry.instanceKey);
      const original = await fs.readFile(entry.composePath, 'utf8');
      // an override or devtools file may name its service {serviceName}, like the main file does; a file without the token is unchanged
      const content = node ? substituteTokens(original, node) : original;
      work.push({ entry, kind, node, content: stripTopLevelThonnasNetwork(content) });
    }
  }

  // Host ports nobody may be given: the proxy, plus every fixed or unaliased default
  const taken = new Set<number>([reverseProxyDefaultHostPort]);
  for (const w of work) {
    for (const p of extractPublishedPorts(w.content)) {
      if (!w.node?.alias || p.envVar === null) taken.add(p.defaultHostPort);
    }
  }
  const derivedLines: string[] = [];
  const derivedByInstall = new Map<string, DerivedPort[]>();
  const aliasedKeys = [...new Set(work.filter((w) => w.node?.alias).map((w) => w.entry.instanceKey))].sort();
  for (const instanceKey of aliasedKeys) {
    const known = new Map<string, DerivedPort>();
    for (const w of work.filter((x) => x.entry.instanceKey === instanceKey)) {
      const result = deriveInstallPorts(w.content, w.node as InfraGraphNode, taken, known);
      w.content = result.content;
      for (const port of result.ports) known.set(port.originalVar, port);
    }
    for (const port of known.values()) {
      taken.add(port.hostPort);
      derivedLines.push(
        `[infra-docker] ${instanceKey}: ${port.originalVar} -> ${port.newVar}, default host port ${port.hostPort} ` +
          `(${port.source === 'graph' ? 'from the infra graph' : `next free above ${port.templateDefault}`})`,
      );
    }
    derivedByInstall.set(instanceKey, [...known.values()]);
  }

  const out: Record<'main' | 'override' | 'devtools', RenderedEntry[]> = { main: [], override: [], devtools: [] };
  const filesByInstall = new Map<string, InstallFragments>();
  for (const w of work) {
    const suffix = w.kind === 'main' ? '' : `.${w.kind}`;
    const fragmentPath = path.join(generatedFragmentsDir, `${sanitizeFragmentName(w.entry.instanceKey)}${suffix}.yml`);
    await fs.writeFile(fragmentPath, w.content);
    out[w.kind].push({
      componentKey: w.entry.componentKey,
      instanceKey: w.entry.instanceKey,
      composePath: fragmentPath,
      relativePath: toPosix(path.relative(componentRoot, fragmentPath)),
      templateDir: path.dirname(w.entry.composePath),
    });
    const install = filesByInstall.get(w.entry.instanceKey) ?? {
      instanceKey: w.entry.instanceKey,
      componentKey: w.entry.componentKey,
      alias: w.node?.alias,
      derivedVars: (derivedByInstall.get(w.entry.instanceKey) ?? []).map((p) => p.newVar),
      graphHostPorts: (w.node?.endpoints ?? []).flatMap((e) => (e.hostPort !== undefined ? [e.hostPort] : [])),
      files: [],
    };
    install.files.push({ kind: w.kind, path: toPosix(path.relative(componentRoot, fragmentPath)), content: w.content });
    filesByInstall.set(w.entry.instanceKey, install);
  }
  return { ...out, fragments: [...filesByInstall.values()], derivedLines };
}

/** @intent Replace the {serviceName} and {hostPort:<endpoint>} tokens of an install's own override/devtools template */
function substituteTokens(content: string, node: InfraGraphNode): string {
  let out = content.replace(/\r\n/g, '\n').replaceAll('{serviceName}', node.serviceName);
  for (const endpoint of node.endpoints) {
    if (endpoint.hostPort !== undefined) out = out.replaceAll(`{hostPort:${endpoint.name}}`, String(endpoint.hostPort));
  }
  return out;
}

