#!/usr/bin/env node
// @intent Discovery-driven infra: generate docker-compose, thonnas-infra.json, reverse-proxy-routes from component metadata
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildPortManifest,
  buildPublishedServices,
  checkRepeatedInstalls,
  extractServiceNames,
  type HostPortManifestEntry,
  type PortSource,
  type PublishedService,
  validateHostPortConflicts,
  validateContainerNames,
  validatePublishedServicePortConflicts,
} from './lib/compose-discovery.js';
import { normalizeComponentInfra } from './lib/normalize-endpoints.js';
import {
  buildReverseProxyRoutes,
  getDependsOnFromRoutes,
  type ReverseProxyRoute,
} from './lib/reverse-proxy.js';
import { resolveRepoRoot } from './lib/resolve-repo-root.js';
import { renderInstalls } from './lib/render-installs.js';
import {
  collectEmulatorServicesFromInfra,
  unionLocalstackServices,
  collectEmulatorS3BucketsFromInfra,
  unionLocalstackS3Buckets,
} from './lib/localstack-services.js';
import { spawnSync } from 'node:child_process';
import { renderSecretsCompose, secretVariableNames, type SecretsComposeEntry, type SecretsFileLike } from './lib/secrets-compose.js';
import {
  DEFAULT_EMULATOR,
  filterToSelectedEmulator,
  buildEmulatorCompatVariables,
  referencesInertEmulator,
  rewriteConsumerCompose,
  resolveEmulatorSelection,
  type EmulatorSelection,
} from './lib/emulator-selection.js';
import {
  serviceNameByInstanceKey,
  type InfraGraph,
} from './lib/graph-compose.js';

interface ComponentMeta {
  name: string;
  componentKey: string;
  /** thonnas.alias, if any -- FEAT-011 instance identity (matches thonnas-cli's buildComponentInstanceKey). */
  alias?: string;
  /** componentKey::alias, or bare componentKey when unaliased. */
  instanceKey: string;
  path: string;
  dependencies: Record<string, string>;
  /** thonnas.implements_strategies; used to find the components that can serve infra.aws.emulator. */
  strategies: string[];
  /** thonnas.module_path, if any: where this component's installed modules live (e.g. "src/modules/"). */
  modulePath?: string;
}

interface DiscoveryEntry {
  /** Set when the include is a rewritten copy: compose resolves the copy's relative paths against this folder. */
  projectDirectory?: string;
  componentKey: string;
  instanceKey: string;
  composePath: string;
  relativePath: string;
}

/**
 * A graph-rendered entry, plus the *original* template's directory. Compose's `include:` resolves
 * relative paths (env_file, bind-mount volumes, build.context) against the included file's own
 * directory -- but the rendered fragment lives in a shared generated/compose-fragments/ dir (so two
 * aliased instances of one component don't collide on filename), not the component's own directory
 * the template author wrote those relative paths against. `project_directory` on the include entry
 * redirects that resolution back to where the template actually lives, without moving the fragment.
 */
interface RenderedEntry extends DiscoveryEntry {
  templateDir: string;
}

interface DiscoveryResult {
  entries: DiscoveryEntry[];
  warnings: string[];
}

interface CliOptions {
  dryRun: boolean;
  verbose: boolean;
  jsonSummary: string | null;
  env: string | null;
  /** Pre-validated slug for `{deploy-slug}` in hostname patterns (matches Thonnas CLI). */
  deploySlug: string | null;
}

interface RootMetadata {
  projectName: string | null;
  orderedPackages: string[];
}

// ComponentInfra extends compose-discovery shape with derivations for reverse-proxy
interface DerivationDescriptor {
  name: string;
  source?: string;
  sourcePath?: string;
}

type ComponentInfra = import('./lib/compose-discovery.js').ComponentInfra &
  import('./lib/reverse-proxy.js').ComponentInfra;

const ORCHESTRATION_PACKAGE = '@thonnas/infra-docker';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = resolveRepoRoot(__dirname);
const componentRoot = path.join(repoRoot, 'components', 'infra-docker');
const componentsDir = path.join(repoRoot, 'components');
const generatedDir = path.join(componentRoot, 'generated');
const generatedComposePath = path.join(generatedDir, 'docker-compose.generated.yml');
const generatedOverridePath = path.join(generatedDir, 'docker-compose.override.generated.yml');
const generatedDevtoolsPath = path.join(generatedDir, 'docker-compose.devtools.generated.yml');
// @intent FEAT-018 phase 4: values-free service -> secret variable mapping, applied by with-secrets.js at start time
const generatedSecretsComposePath = path.join(generatedDir, 'docker-compose.secrets.generated.yml');
const generatedInfraPath = path.join(generatedDir, 'thonnas-infra.generated.json');
// @intent FEAT-016: the runtime-neutral port manifest the thonnas CLI reads (declared in thonnas-package.json)
const generatedHostPortsPath = path.join(generatedDir, 'host-ports.json');
// @intent The reverse proxy is generated as text (not read from a component fragment), so its host port is
// declared once here and used both in the generated compose and in the port manifest
const REVERSE_PROXY_HOST_PORT_KEY = 'REVERSE_PROXY_HOST_PORT';
const REVERSE_PROXY_DEFAULT_HOST_PORT = 80;
const generatedRoutesPath = path.join(generatedDir, 'reverse-proxy-routes.txt');
const generatedLocalstackServicesPath = path.join(generatedDir, 'INFRA_LOCALSTACK_SERVICES');
const generatedLocalstackBucketsPath = path.join(generatedDir, 'INFRA_LOCALSTACK_S3_BUCKETS');
const generatedLocalstackEnvPath = path.join(generatedDir, '.env.localstack');
const generatedEmulatorEnvPath = path.join(generatedDir, '.env.emulator');
// @intent FEAT-011: rendered per-instance compose fragments live under generated/, same convention
// (and same gitignore treatment) as every other build-time output in this component.
const generatedFragmentsDir = path.join(generatedDir, 'compose-fragments');

const args = parseArgs(process.argv.slice(2));

async function main(): Promise<void> {
  try {
    await fs.mkdir(generatedDir, { recursive: true });

    const componentMap = await buildComponentMap();
    const rootMetadata = await readRootMetadata();
    // @intent FEAT-001: one AWS emulator per project; the other stays installed but inert
    const emulatorSelection = resolveEmulatorSelection({
      env: args.env ?? process.env.THONNAS_ENV ?? 'development',
      processEnv: process.env,
      projectConfig: await readProjectConfig(),
      components: [...componentMap.values()].map((c) => ({ componentKey: c.componentKey, strategies: c.strategies })),
    });
    if (emulatorSelection.candidates.length > 0) {
      console.log(
        `AWS emulator: ${emulatorSelection.selected ?? '(none)'} (${emulatorSelection.source}); installed: ${emulatorSelection.candidates.join(', ')}`,
      );
    }

    const mainDiscovery = await discoverCompose(componentMap, rootMetadata.orderedPackages, 'docker-compose.yml');
    const overrideDiscovery = await discoverCompose(componentMap, rootMetadata.orderedPackages, 'docker-compose.override.yml');
    const devtoolsDiscovery = await discoverCompose(componentMap, rootMetadata.orderedPackages, 'docker-compose.devtools.yml');

    if (mainDiscovery.entries.length === 0) {
      console.warn('No components depend on infra-docker with docker-compose.yml. Nothing to include.');
    }

    // @intent FEAT-011: render each component's compose *template* (see graph-compose.ts) into a
    // concrete fragment using thonnas-cli's infra-graph.{env}.json -- alias-safe service name,
    // resolved host ports, and depends_on for strategy-resolved dependencies. Only the *rendered*
    // fragments are included in the generated compose file; the original per-component directories
    // (and their thonnas-infra.json) remain the source `infraByKey`/routes/localstack below read from.
    const env = args.env ?? process.env.THONNAS_ENV ?? 'development';
    const graph = await readInfraGraph(env);
    // @intent FEAT-016 Phase 6: installs of one component with a thonnas.alias get their own host-port variables
    // (and defaults) in the main, override and devtools fragments; the first install keeps today's names
    const installs = await renderInstalls(mainDiscovery.entries, overrideDiscovery.entries, devtoolsDiscovery.entries, graph, {
      generatedFragmentsDir,
      componentRoot,
      reverseProxyDefaultHostPort: REVERSE_PROXY_DEFAULT_HOST_PORT,
    });
    const renderedEntries = installs.main;

    await validateComposeFiles(renderedEntries);
    // @intent FEAT-016 Phase 6: checks on the rendered files, so they see the derived ports; they only fail for a
    // component installed more than once (a component installed once keeps the warnings below)
    const repeatedErrors = checkRepeatedInstalls(installs.fragments, {
      key: REVERSE_PROXY_HOST_PORT_KEY,
      default: REVERSE_PROXY_DEFAULT_HOST_PORT,
    });
    if (repeatedErrors.length > 0) {
      throw new Error(
        `A component installed more than once cannot be built as it is:\n${repeatedErrors.map((e) => `  - ${e}`).join('\n')}`,
      );
    }
    installs.derivedLines.forEach((line) => console.log(line));
    // @intent The existing duplicate-default check keeps reading the original templates of components installed once, exactly
    // as before (rendered files would add the literal numbers of {hostPort:...} tokens and could fail projects that built
    // before); components installed more than once are covered by checkRepeatedInstalls above.
    const installCount = new Map<string, number>();
    for (const e of mainDiscovery.entries) installCount.set(e.componentKey, (installCount.get(e.componentKey) ?? 0) + 1);
    await validateHostPortConflicts(
      mainDiscovery.entries.filter((e) => installCount.get(e.componentKey) === 1),
      (p) => fs.readFile(p, 'utf8'),
    );
    // @intent FEAT-016: warn (not fail) about fixed container names that block parallel checkouts
    await validateContainerNames(renderedEntries, (p) => fs.readFile(p, 'utf8'));

    // @intent FEAT-011: same graph-resolved names used to render compose fragments above, now also
    // used for the external/reverse-proxy path -- one resolution, not two independently-alias-blind ones.
    const serviceNames = serviceNameByInstanceKey(graph);

    const infraByKey = await loadComponentInfra(mainDiscovery.entries);
    const publishedServices = buildPublishedServices(mainDiscovery.entries, infraByKey, env, serviceNames);
    validatePublishedServicePortConflicts(mainDiscovery.entries, infraByKey, env, serviceNames);
    const rootDomain = await resolveRootDomain(env);
    const routes = buildReverseProxyRoutes(mainDiscovery.entries, infraByKey, env, serviceNames);

    const localstackServices = await collectInstalledLocalstackServices(componentMap);
    const localstackS3Buckets = await collectInstalledLocalstackS3Buckets(componentMap);
    if (!args.dryRun) {
      await writeGeneratedCompose(renderedEntries, rootMetadata.projectName ?? undefined, routes);
      const selectedOverrides = await rewriteConsumerOverrides(
        filterToSelectedEmulator(installs.override, emulatorSelection),
        emulatorSelection,
      );
      await writeGeneratedOverride(selectedOverrides);
      await writeGeneratedDevtools(installs.devtools, rootMetadata.projectName ?? undefined);
      await writeGeneratedInfra(publishedServices);
      await writeGeneratedSecretsCompose(renderedEntries, componentMap);
      // @intent FEAT-016: every host port the generated stack publishes (graph-rendered fragments, overrides,
      // devtools and the reverse proxy), so the CLI can give each checkout its own free ports
      const portSources: PortSource[] = [
        ...[...renderedEntries, ...selectedOverrides, ...installs.devtools].map((e) => ({
          // @intent FEAT-016 Phase 6: the install name (not the component key), so labels tell installs apart
          componentKey: e.instanceKey,
          composePath: e.composePath,
        })),
      ];
      const proxyPort: HostPortManifestEntry = {
        key: REVERSE_PROXY_HOST_PORT_KEY,
        default: REVERSE_PROXY_DEFAULT_HOST_PORT,
        label: 'infra-docker-reverse-proxy',
      };
      const { manifest: hostPorts, warnings: hostPortWarnings } = await buildPortManifest(
        portSources,
        (p) => fs.readFile(p, 'utf8'),
        [proxyPort],
      );
      hostPortWarnings.forEach((w) => console.warn(`WARN: ${w}`));
      await fs.writeFile(generatedHostPortsPath, JSON.stringify(hostPorts, null, 2) + '\n');
      if (process.env.THONNAS_SKIP_COMPOSE_VALIDATE !== '1') await validateGeneratedStack(mainDiscovery.entries);
      await writeGeneratedEmulatorEnv(emulatorSelection, localstackServices, localstackS3Buckets, componentMap);
      await writeGeneratedRoutes(
        routes,
        publishedServices,
        env,
        rootDomain,
        rootMetadata.projectName ?? null,
        args.deploySlug ?? process.env.THONNAS_DEPLOY_SLUG ?? null,
      );
    }

    // Optional debug artifact: not used by other scripts; pass --json-summary <path> to write discovery summary
    if (args.jsonSummary) {
      await fs.writeFile(
        args.jsonSummary,
        JSON.stringify(
          {
            generatedAt: new Date().toISOString(),
            dryRun: args.dryRun,
            main: mainDiscovery.entries,
            override: overrideDiscovery.entries,
            devtools: devtoolsDiscovery.entries,
            warnings: [...mainDiscovery.warnings, ...overrideDiscovery.warnings, ...devtoolsDiscovery.warnings],
          },
          null,
          2,
        ),
      );
    }

    [...mainDiscovery.warnings, ...overrideDiscovery.warnings, ...devtoolsDiscovery.warnings].forEach((w) =>
      console.warn(`WARN: ${w}`),
    );
    console.log(
      args.dryRun
        ? 'Dry run complete (no files written).'
        : `Generated ${path.relative(repoRoot, generatedDir)}/ (compose, thonnas-infra.generated.json, reverse-proxy-routes.txt, INFRA_LOCALSTACK_SERVICES)`,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`e2e-build failed: ${message}`);
    process.exitCode = 1;
  }
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = { dryRun: false, verbose: false, jsonSummary: null, env: null, deploySlug: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--verbose') opts.verbose = true;
    else if (arg === '--env') {
      const next = argv[i + 1];
      if (!next) throw new Error('--env requires a value (e.g. development, beta)');
      opts.env = next;
      i += 1;
    } else if (arg.startsWith('--env=')) {
      opts.env = arg.slice(6);
    } else if (arg === '--deploy-slug') {
      const next = argv[i + 1];
      if (!next) throw new Error('--deploy-slug requires a value (pre-validated deploy slug)');
      opts.deploySlug = next;
      i += 1;
    } else if (arg.startsWith('--deploy-slug=')) {
      opts.deploySlug = arg.slice('--deploy-slug='.length);
    } else if (arg === '--json-summary') {
      // Optional: write discovery summary to a JSON file (debug only; not used by other scripts)
      const next = argv[i + 1];
      if (!next) throw new Error('--json-summary requires a file path');
      opts.jsonSummary = path.resolve(next);
      i += 1;
    }
  }
  return opts;
}

async function loadJson<T>(filePath: string): Promise<T> {
  const content = await fs.readFile(filePath, 'utf8');
  return JSON.parse(content) as T;
}

/** @intent Resolve root domain: THONNAS_ROOT_DOMAIN overrides; local/development default to localhost; then project/config.json per env; then thonnas-package.json thonnas.root_domain */
async function resolveRootDomain(env: string): Promise<string> {
  const override = process.env.THONNAS_ROOT_DOMAIN?.trim();
  if (override) return override;
  if (env === 'local' || env === 'development') return 'localhost';
  const projectConfigPath = path.join(repoRoot, 'project', 'config.json');
  try {
    const config = await loadJson<Record<string, Record<string, unknown>>>(projectConfigPath);
    const domain =
      (typeof config[env]?.THONNAS_ROOT_DOMAIN === 'string' && (config[env].THONNAS_ROOT_DOMAIN as string).trim()) ||
      (typeof config.default?.THONNAS_ROOT_DOMAIN === 'string' && (config.default.THONNAS_ROOT_DOMAIN as string).trim());
    if (domain) return domain;
  } catch {
    // ignore missing or invalid project config
  }
  const rootPkgPath = path.join(repoRoot, 'thonnas-package.json');
  try {
    const pkg = await loadJson<{ thonnas?: { root_domain?: string } }>(rootPkgPath);
    const domain = pkg?.thonnas?.root_domain?.trim();
    return domain ?? 'localhost';
  } catch {
    return 'localhost';
  }
}

// @intent Key by component path so duplicate package names (e.g. api-nest vs api-nest-thonnas-marketplace) don't overwrite.
// Include symlinked directories (e.g. infra-cdk -> baseline-cursor-v3): stat() follows symlinks; entry.isDirectory() is false for symlinks.
async function buildComponentMap(): Promise<Map<string, ComponentMeta>> {
  const entries = await fs.readdir(componentsDir, { withFileTypes: true });
  const map = new Map<string, ComponentMeta>();
  for (const entry of entries) {
    const componentPath = path.join(componentsDir, entry.name);
    try {
      const stat = await fs.stat(componentPath);
      if (!stat.isDirectory()) continue;
    } catch {
      continue;
    }
    const pkgPath = path.join(componentPath, 'thonnas-package.json');
    try {
      const pkg = await loadJson<{
        name: string;
        thonnas?: { key?: string; alias?: string; implements_strategies?: string[]; module_path?: string };
        dependencies?: Record<string, string>;
      }>(pkgPath);
      const componentKey = pkg.thonnas?.key ?? entry.name;
      const alias = pkg.thonnas?.alias?.trim() || undefined;
      map.set(componentPath, {
        name: pkg.name,
        componentKey,
        alias,
        instanceKey: alias ? `${componentKey}::${alias}` : componentKey,
        path: componentPath,
        dependencies: pkg.dependencies ?? {},
        strategies: Array.isArray(pkg.thonnas?.implements_strategies) ? pkg.thonnas.implements_strategies : [],
        modulePath: pkg.thonnas?.module_path?.trim() || undefined,
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return map;
}

async function readRootMetadata(): Promise<RootMetadata> {
  const rootPkg = await loadJson<{ name?: string; dependencies?: Record<string, string> }>(
    path.join(repoRoot, 'thonnas-package.json'),
  );
  const rawName = typeof rootPkg.name === 'string' ? rootPkg.name.trim() : '';
  return {
    projectName: rawName.length > 0 ? rawName : null,
    orderedPackages: rootPkg.dependencies ? Object.keys(rootPkg.dependencies) : [],
  };
}

function dependsOnOrchestrator(component: ComponentMeta): boolean {
  return (
    component.name !== ORCHESTRATION_PACKAGE &&
    Object.prototype.hasOwnProperty.call(component.dependencies, ORCHESTRATION_PACKAGE)
  );
}

async function discoverCompose(
  componentMap: Map<string, ComponentMeta>,
  orderedPackages: string[],
  composeFileName: string,
): Promise<DiscoveryResult> {
  const warnings: string[] = [];
  const selected: ComponentMeta[] = [];
  const seenPaths = new Set<string>();

  for (const pkgName of orderedPackages) {
    for (const component of componentMap.values()) {
      if (component.name === pkgName && dependsOnOrchestrator(component)) {
        selected.push(component);
        seenPaths.add(component.path);
        break;
      }
    }
  }
  const extras = Array.from(componentMap.values()).filter(
    (c) => !seenPaths.has(c.path) && dependsOnOrchestrator(c),
  );
  extras.sort((a, b) => a.componentKey.localeCompare(b.componentKey));
  selected.push(...extras);

  const entries: DiscoveryEntry[] = [];
  for (const component of selected) {
    const composePath = path.join(component.path, composeFileName);
    try {
      await fs.access(composePath);
    } catch {
      warnings.push(
        `Skipping ${component.componentKey}: ${composeFileName} not found (${path.relative(repoRoot, composePath)})`,
      );
      continue;
    }
    entries.push({
      componentKey: component.componentKey,
      instanceKey: component.instanceKey,
      composePath,
      relativePath: toPosix(path.relative(componentRoot, composePath)),
    });
  }
  return { entries, warnings };
}

function toPosix(p: string): string {
  return p.split(path.sep).join('/');
}

async function validateComposeFiles(entries: DiscoveryEntry[]): Promise<void> {
  const serviceOwners = new Map<string, string>();
  for (const entry of entries) {
    const content = await fs.readFile(entry.composePath, 'utf8');
    const services = extractServiceNames(content);
    if (services.length === 0) {
      throw new Error(`Compose file for ${entry.componentKey} does not declare any services.`);
    }
    for (const name of services) {
      if (serviceOwners.has(name)) {
        throw new Error(
          `Service "${name}" defined in both ${serviceOwners.get(name)} and ${entry.componentKey}. Rename or namespace services.`,
        );
      }
      serviceOwners.set(name, entry.componentKey);
    }
  }
}

/** @intent Read extras from every installed component, even without a compose file */
async function collectInstalledLocalstackServices(
  componentMap: Map<string, ComponentMeta>,
): Promise<string> {
  const contributed: string[] = [];
  for (const component of componentMap.values()) {
    const infraPath = path.join(component.path, 'thonnas-infra.json');
    try {
      const raw = await loadJson<unknown>(infraPath);
      contributed.push(...collectEmulatorServicesFromInfra(raw));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return unionLocalstackServices(contributed);
}

/** @intent Read dev-only S3 bucket extras from every installed component's thonnas-infra.json */
async function collectInstalledLocalstackS3Buckets(
  componentMap: Map<string, ComponentMeta>,
): Promise<string> {
  const contributed: string[] = [];
  for (const component of componentMap.values()) {
    const infraPath = path.join(component.path, 'thonnas-infra.json');
    try {
      const raw = await loadJson<unknown>(infraPath);
      contributed.push(...collectEmulatorS3BucketsFromInfra(raw));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return unionLocalstackS3Buckets(contributed);
}

// @intent Read project/config.json for the emulator selection; a missing file means no setting, a malformed one is an error
async function readProjectConfig(): Promise<Record<string, Record<string, unknown>> | undefined> {
  try {
    return await loadJson<Record<string, Record<string, unknown>>>(path.join(repoRoot, 'project', 'config.json'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new Error(`project/config.json could not be read, so the emulator selection cannot be resolved: ${(error as Error).message}`);
  }
}

// @intent Consumers that name the unselected emulator (depends_on, default URL) get a rewritten copy under generated/consumers/,
// included with project_directory set to their own folder; compose rejects a depends_on on a service that is not defined.
// Anything that cannot be rewritten (no known profile) is reported instead of failing later in docker compose.
async function rewriteConsumerOverrides<T extends DiscoveryEntry & { templateDir?: string; instanceKey?: string }>(entries: T[], selection: EmulatorSelection): Promise<T[]> {
  const consumersDir = path.join(generatedDir, 'consumers');
  await fs.rm(consumersDir, { recursive: true, force: true });
  if (selection.candidates.length < 2) return entries;
  const result: T[] = [];
  for (const entry of entries) {
    const text = await fs.readFile(entry.composePath, 'utf8');
    const rewritten = rewriteConsumerCompose(text, selection);
    if (!rewritten) {
      result.push(entry);
      continue;
    }
    for (const key of rewritten.unknown) {
      console.warn(
        `WARNING: ${entry.relativePath} refers to ${key}, which is not the selected emulator (${selection.selected}) and has no known rewrite. ` +
          `Its docker compose services cannot start until ${entry.componentKey} is pointed at ${selection.selected}.`,
      );
    }
    if (rewritten.text === text) {
      result.push(entry);
      continue;
    }
    await fs.mkdir(consumersDir, { recursive: true });
    const copyPath = path.join(consumersDir, `${(entry.instanceKey ?? entry.componentKey).replace(/[^\w.-]+/g, '_')}.override.yml`);
    await fs.writeFile(copyPath, `# Generated by e2e-build from ${toPosix(path.relative(generatedDir, entry.composePath))} for the selected emulator ${selection.selected} - do not edit\n${rewritten.text}`);
    console.log(`AWS emulator: rewrote ${entry.relativePath} for ${selection.selected} -> ${toPosix(path.relative(generatedDir, copyPath))}`);
    result.push({ ...entry, composePath: copyPath, projectDirectory: entry.templateDir ?? path.dirname(entry.composePath) } as T);
  }
  return result;
}

// @intent Write the selected emulator's env file; LocalStack output is unchanged, and the other family's files are removed
async function writeGeneratedEmulatorEnv(
  selection: EmulatorSelection,
  services: string,
  s3Buckets: string,
  componentMap: Map<string, ComponentMeta>,
): Promise<void> {
  const useLocalstack = selection.selected === undefined || selection.selected === DEFAULT_EMULATOR;
  if (useLocalstack) {
    await fs.writeFile(generatedLocalstackServicesPath, `${services}\n`);
    await fs.writeFile(generatedLocalstackBucketsPath, `${s3Buckets}\n`);
    await fs.writeFile(
      generatedLocalstackEnvPath,
      `INFRA_LOCALSTACK_SERVICES=${services}\nINFRA_LOCALSTACK_S3_BUCKETS=${s3Buckets}\n`,
    );
    await fs.rm(generatedEmulatorEnvPath, { force: true });
    return;
  }
  const selected = [...componentMap.values()].find((component) => component.componentKey === selection.selected);
  const compat = buildEmulatorCompatVariables({
    selected: selection.selected,
    componentPath: selected ? toPosix(path.relative(repoRoot, selected.path)) : '',
    region: process.env.INFRA_AWS_EMULATOR_REGION,
  });
  const compatLines = Object.entries(compat).map(([key, value]) => `${key}=${value}\n`).join('');
  await fs.writeFile(
    generatedEmulatorEnvPath,
    `INFRA_AWS_EMULATOR_SERVICES=${services}\nINFRA_AWS_EMULATOR_S3_BUCKETS=${s3Buckets}\n${compatLines}`,
  );
  for (const stale of [generatedLocalstackServicesPath, generatedLocalstackBucketsPath, generatedLocalstackEnvPath]) {
    await fs.rm(stale, { force: true });
  }
}

async function loadComponentInfra(entries: DiscoveryEntry[]): Promise<Map<string, ComponentInfra>> {
  const map = new Map<string, ComponentInfra>();
  for (const entry of entries) {
    const infraPath = path.join(path.dirname(entry.composePath), 'thonnas-infra.json');
    try {
      const raw = await loadJson<Record<string, unknown>>(infraPath);
      const normalized = normalizeComponentInfra(raw) as ComponentInfra;
      map.set(entry.componentKey, normalized);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return map;
}

// @intent FEAT-011: load thonnas-cli's generated graph. This build fails closed (a clear error, not
// a silent fallback to the pre-FEAT-011 raw-include behavior) when it's missing -- run
// `thonnas infra graph --env <env>` first, same fail-closed contract as config resolve/infra-cdk.
async function readInfraGraph(env: string): Promise<InfraGraph> {
  const graphPath = path.join(repoRoot, 'project', 'generated', `infra-graph.${env}.json`);
  try {
    return await loadJson<InfraGraph>(graphPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(
        `${path.relative(repoRoot, graphPath)} not found. Run "thonnas infra graph --env ${env}" before ` +
          'building infra-docker\'s compose output.',
      );
    }
    throw error;
  }
}

async function writeGeneratedCompose(
  entries: RenderedEntry[],
  composeName: string | undefined,
  routes: ReverseProxyRoute[],
): Promise<void> {
  const includeBlock =
    entries.length === 0
      ? 'include: []\n\n'
      : `include:\n${entries
          .map(
            (e) =>
              `  - path: ${toPosix(path.relative(generatedDir, e.composePath))}\n` +
              `    project_directory: ${toPosix(path.relative(generatedDir, e.templateDir))}`,
          )
          .join('\n')}\n\n`;
  const nameLine = composeName ? `name: ${composeName}\n\n` : '';
  // @intent Default THONNAS_NETWORK_NAME to this project's own name, not the bare literal
  // "thonnas-network" -- two independent thonnas projects on the same host would otherwise both
  // join the exact same Docker network, exposing every service's DNS name across projects and
  // risking the exact "conflicts with imported resource" failure fixed in
  // stripTopLevelThonnasNetwork() (graph-compose.ts) the moment their generated compose
  // definitions of that one shared network ever drift. THONNAS_NETWORK_NAME still overrides this
  // explicitly (e.g. infra-oracle-cloud's own staging/production-on-one-host topology, where the
  // project name alone isn't enough to tell the two environments apart).
  const defaultNetworkName = composeName ? `${composeName}-thonnas-network` : 'thonnas-network';
  const dependsOnServices = getDependsOnFromRoutes(routes);
  const dependsOnBlock =
    dependsOnServices.length === 0
      ? ''
      : `    depends_on:\n${dependsOnServices.map((s) => `      - ${s}`).join('\n')}\n`;
  // Routes file: host|upstream|websocket per line (literal hostnames from e2e-build; no runtime substitution)
  const routesVolume = '    volumes:\n      - ./reverse-proxy-routes.txt:/opt/thonnas-routes/routes.txt:ro\n';
  // @intent Resolve to a REAL, symlink-free absolute path, not a relative "..", when this
  // component is dest-linked (components/infra-docker is itself a symlink/junction into a
  // separate worktree for live package development). Docker Desktop's build-context submission
  // to the daemon does not reliably follow that reparse point on Windows even though every
  // other relative path here (include:, project_directory:) resolves fine -- those are plain
  // client-side YAML/file reads, not a build-context upload. A relative ".." computed fine for
  // a plain installed copy but failed with "failed to evaluate path .../reverse-proxy/Dockerfile
  // ... cannot find the path specified" the moment infra-docker was dest-linked. Pre-resolving
  // here, once, at generation time (vs. relying on Docker's own runtime symlink resolution)
  // sidesteps the problem entirely and costs nothing for the common, non-dest-linked case.
  const reverseProxyContext = toPosix(await fs.realpath(componentRoot));
  const reverseProxyDockerfile = 'reverse-proxy/Dockerfile';
  // @intent FEAT-016: the label holds the REAL project root (symlinks and junctions resolved), the same
  // spelling the thonnas CLI hands to scripts/instance-status.sh, so a dev-linked checkout is recognized
  const projectRootLabel = toPosix(await fs.realpath(repoRoot));
  const content = `# Generated by e2e-build - do not edit
${nameLine}${includeBlock}services:
  infra-docker-reverse-proxy:
    build:
      context: ${reverseProxyContext}
      dockerfile: ${reverseProxyDockerfile}
    restart: unless-stopped
    # @intent FEAT-016: records which project root owns this stack so scripts/instance-status.sh can tell
    # one checkout's stack from another's, whatever compose's working-directory label says
    labels:
      com.thonnas.project-root: "${projectRootLabel}"
    ports:
      - "\${${REVERSE_PROXY_HOST_PORT_KEY}:-${REVERSE_PROXY_DEFAULT_HOST_PORT}}:80"
    environment:
      INFRA_DOCKER_PROXY_MAX_BODY_SIZE: \${INFRA_DOCKER_PROXY_MAX_BODY_SIZE:-500m}
${dependsOnBlock}${routesVolume}    networks:
      - thonnas-network

networks:
  thonnas-network:
    external: true
    # @intent Lets two environments share one host without colliding on the same Docker network
    # (e.g. infra-oracle-cloud's staging/production compose-host topology) -- the Compose-internal
    # alias "thonnas-network" above stays fixed (every fragment's own \`networks: - thonnas-network\`
    # reference is unaffected); only the REAL underlying network name changes. Defaults to this
    # project's own name (not a bare, cross-project-colliding literal) so two independent thonnas
    # projects on one host never join the same network without being told to.
    name: \${THONNAS_NETWORK_NAME:-${defaultNetworkName}}
`;
  await fs.writeFile(generatedComposePath, content);
}

/** @intent Declare, per compose service, the secret variables its component's thonnas-secrets.json names. Never reads a secret value. */
async function writeGeneratedSecretsCompose(
  entries: RenderedEntry[],
  componentMap: Map<string, ComponentMeta>,
): Promise<void> {
  const byInstance = new Map<string, ComponentMeta>();
  for (const c of componentMap.values()) byInstance.set(c.instanceKey, c);
  const mapped: SecretsComposeEntry[] = [];
  for (const entry of entries) {
    const component = byInstance.get(entry.instanceKey);
    if (!component) continue;
    const files: SecretsFileLike[] = [];
    try {
      files.push(await loadJson<SecretsFileLike>(path.join(component.path, 'thonnas-secrets.json')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    // @intent A module installed inline declares its secrets in module_path/<module>/thonnas-secrets.json, not in the component
    // root file. Without reading those, resolve stores the secret but no compose variable carries it into the container.
    if (component.modulePath) {
      const moduleBase = path.join(component.path, component.modulePath);
      try {
        for (const dirent of await fs.readdir(moduleBase, { withFileTypes: true })) {
          if (!dirent.isDirectory()) continue;
          try {
            files.push(await loadJson<SecretsFileLike>(path.join(moduleBase, dirent.name, 'thonnas-secrets.json')));
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
          }
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
    const variables = secretVariableNames(files);
    if (variables.length === 0) continue;
    const services = extractServiceNames(await fs.readFile(entry.composePath, 'utf8'));
    if (services.length === 0) {
      console.warn(`WARN: ${entry.componentKey} declares secrets but its compose file has no services; secrets are not injected.`);
      continue;
    }
    mapped.push({ instanceKey: entry.instanceKey, services, variables });
  }
  await fs.writeFile(generatedSecretsComposePath, renderSecretsCompose(mapped));
}

async function writeGeneratedOverride(entries: RenderedEntry[]): Promise<void> {
  const includeBlock =
    entries.length === 0
      ? 'include: []\n'
      : `include:\n${entries
          .map((e) => {
            const lines = [`  - path: ${toPosix(path.relative(generatedDir, e.composePath))}`];
            const projectDir = e.projectDirectory ?? e.templateDir;
            if (projectDir) lines.push(`    project_directory: ${toPosix(path.relative(generatedDir, projectDir))}`);
            return lines.join('\n');
          })
          .join('\n')}\n`;
  const content = `# Generated by e2e-build - do not edit\n${includeBlock}`;
  await fs.writeFile(generatedOverridePath, content);
}

/**
 * @intent Optional hardening: when docker is available, validate the generated stack parses and
 * fail naming the generated file(s) that still carry a top-level thonnas-network declaration.
 */
async function validateGeneratedStack(entries: DiscoveryEntry[]): Promise<void> {
  const probe = spawnSync('docker', ['compose', 'version'], { encoding: 'utf8' });
  if (probe.error || probe.status !== 0) return; // docker unavailable: skip silently
  const r = spawnSync(
    'docker',
    ['compose', '-f', 'docker-compose.yml', '-f', 'docker-compose.override.yml', 'config', '-q'],
    { cwd: componentRoot, encoding: 'utf8' },
  );
  if (r.status === 0) return;
  const detail = (r.stderr || r.stdout || '').trim();
  // @intent e2e-build also runs during `config resolve`, before per-component .env.<env> files exist;
  // that is an environment-not-ready condition, not a generator bug, so don't fail the build on it.
  if (/env file .* not found/i.test(detail)) {
    console.warn('WARN: skipped docker compose config validation (component .env files not generated yet).');
    return;
  }
  let hint = '';
  if (/conflicts with imported resource/.test(detail)) {
    const offenders: string[] = [];
    for (const f of await fs.readdir(generatedFragmentsDir)) {
      const text = await fs.readFile(path.join(generatedFragmentsDir, f), 'utf8');
      if (/^networks:\s*$/m.test(text) && /^ {2}thonnas-network:/m.test(text)) offenders.push(f);
    }
    hint = offenders.length
      ? ` Offending generated file(s): ${offenders.map((f) => `generated/compose-fragments/${f}`).join(', ')}.`
      : ' A component compose/override file declares a conflicting top-level `networks:` entry.';
  }
  const names = entries.map((e) => e.componentKey).join(', ');
  throw new Error(
    `Generated compose stack failed "docker compose config" (components: ${names}).${hint}\n${detail}\n` +
      'Fix the component compose file and re-run "thonnas build" (or "npm run e2e-build" in components/infra-docker).',
  );
}


// @intent Paths in generated file are relative to generated/; shadow only this component's node_modules in devtools-node
async function writeGeneratedDevtools(entries: (DiscoveryEntry & { templateDir: string })[], projectName?: string): Promise<void> {
  const nameLine = projectName ? `name: ${projectName}\n\n` : '';
  const includeBlock =
    entries.length === 0
      ? 'include: []\n'
      : `include:\n${entries
          .map(
            (e) =>
              `  - path: ${toPosix(path.relative(generatedDir, e.composePath))}\n` +
              `    project_directory: ${toPosix(path.relative(generatedDir, e.templateDir))}`,
          )
          .join('\n')}\n`;

  const infraRel = toPosix(path.relative(repoRoot, componentRoot));
  const devtoolsNodeVolumes = [
    '    - ../../../:/workspace',
    '    - devtools-node-modules:/workspace/node_modules',
    '    - devtools-pnpm-store:/root/.pnpm-store',
    `    - /workspace/${infraRel}/node_modules`,
  ];
  const devtoolsNodeBlock = `
services:
  devtools-node:
    image: node:20-alpine
    working_dir: /workspace
    volumes:
${devtoolsNodeVolumes.join('\n')}
    environment:
      - NODE_ENV=development
    command: ["tail", "-f", "/dev/null"]
    labels:
      com.thonnas.component: "devtools-node"
      com.thonnas.component-type: "devtools"
    networks:
      - thonnas-network
`;

  const content = `# Generated by e2e-build - do not edit
${nameLine}${includeBlock}${devtoolsNodeBlock}`;
  await fs.writeFile(generatedDevtoolsPath, content);
}

// @intent Write only discovered publishedServices; consumers merge with base thonnas-infra.json
async function writeGeneratedInfra(publishedServices: PublishedService[]): Promise<void> {
  const payload = { publishedServices };
  await fs.writeFile(generatedInfraPath, JSON.stringify(payload, null, 2));
}

// @intent For prod/production, omit env and deploy-slug from hostnames so e.g. {deploy-slug}.{env}.api.{rootDomain} → api.{rootDomain}
function getEnvForHost(env: string): string {
  const lower = env.toLowerCase();
  return lower === 'prod' || lower === 'production' ? '' : env;
}

// @intent Compute value for {deploy-slug} placeholder; slug is CLI-pre-validated
function computeDeploySlugPrefix(env: string, deploySlug: string | null | undefined): string {
  const lowerEnv = env.toLowerCase();
  if (lowerEnv === 'prod' || lowerEnv === 'production') return '';
  if (!deploySlug || !deploySlug.trim()) return '';
  const s = deploySlug.trim().toLowerCase();
  if (s === lowerEnv) return '';
  return s;
}

// @intent After token replacement: strip leading period and collapse multiple periods to one
function postProcessHost(value: string): string {
  if (value == null || value === '') return value;
  return value.replace(/^\.+/, '').replace(/\.\.+/g, '.');
}

/** @intent Resolve hostname from pattern using deploy-slug/env/rootDomain; used for nginx-ready routes file. */
function resolveHostnamePattern(
  pattern: string,
  env: string,
  rootDomain: string,
  componentKey: string,
  rawDeploySlug: string | null | undefined,
): string {
  const slugPrefix = computeDeploySlugPrefix(env, rawDeploySlug);
  const envValue = getEnvForHost(env);
  const raw = pattern
    .replace(/\{deploy-slug\}/g, slugPrefix)
    .replace(/\{env\}/g, envValue)
    .replace(/\{rootDomain\}/g, rootDomain)
    .replace(/\{component\}/g, componentKey);
  return postProcessHost(raw);
}

/** @intent Slug for hostname: strip @, replace / with -, trim; avoid conflicting localhost when rootDomain is localhost. */
function slugForHostname(projectName: string | null): string {
  if (!projectName || !projectName.trim()) return 'app';
  return projectName
    .replace(/@/g, '')
    .replace(/\//g, '-')
    .trim()
    .toLowerCase();
}

/** @intent One line per route: host|upstream|websocket. Literal hostnames so nginx needs no env lookup or substitution. */
async function writeGeneratedRoutes(
  routes: ReverseProxyRoute[],
  publishedServices: PublishedService[],
  env: string,
  rootDomain: string,
  projectName: string | null,
  rawDeploySlug: string | null,
): Promise<void> {
  const serviceByName = new Map(publishedServices.map((s) => [s.name, s]));
  const projectSlug = slugForHostname(projectName);
  const lines = routes.map((r) => {
    const serviceName = r.upstream.split(':')[0];
    const service = serviceByName.get(serviceName);
    const pattern = service?.hostnamePattern ?? `{env}.${serviceName}.{rootDomain}`;
    // @intent Always resolve pattern so routes file has literal hostnames (defaultHost from infra may be a template)
    let host = resolveHostnamePattern(
      r.defaultHost ?? pattern,
      env,
      rootDomain,
      r.componentKey,
      rawDeploySlug,
    );
    // @intent When host is exactly localhost, use project-component.localhost to avoid nginx conflicting server_name
    if (host === 'localhost') {
      host = `${projectSlug}-${r.componentKey}.localhost`;
    }
    return `${host}|${r.upstream}|${r.websocket}`;
  });
  const content = '# Generated by e2e-build - do not edit\n' + lines.join('\n') + '\n';
  await fs.writeFile(generatedRoutesPath, content);
}

void main();


