import * as fs from 'fs-extra';
import * as path from 'path';
import { Logger } from '../logger';
import {
  DiscoveredComponent,
  DiscoveredLib,
  DiscoveredModule,
  discoverAll,
  discoverLibs,
} from '../discovery';
import { getGlobalRoot } from '../thonnas-paths';
import { resolveRegistryUrlForPublish } from '../package-source-config';
import { discoverAiSyncScriptUnits, runAiSyncScripts } from './ai-sync-script-runner';
import {
  FRONTMATTER_RE,
  STRATEGY_RULE_NO_STAGES,
  STRATEGY_RULE_PREFIX,
  collectActiveStrategies,
  collectFiles,
  loadStrategySpecs,
  readRuleFrontmatter,
  resolveStrategyRuleSources,
  stampStrategyRuleBanner,
  StrategyPackageRef,
} from './strategy-rules';

/** `strategy` sources are the `rules/` of an active strategy's `.rulesync/strategies/<folder>` (FEAT-001 US-16). */
export type RulesyncSourceKind = 'lib' | 'strategy' | 'component' | 'module' | 'project';

export interface RulesyncSource {
  kind: RulesyncSourceKind;
  name: string;
  path: string;
  rulesyncPath: string;
  rulePrefix?: string;
  order: number;
  /** `strategy` sources only: the active key that activated the strategy (its own key or one it `supersedes`). */
  activatedBy?: string;
}

/** Rulesync features a pass can generate. */
export type RulesyncFeature = 'rules' | 'ignore' | 'mcp' | 'subagents' | 'commands' | 'skills' | 'hooks' | 'permissions';

export type AggregateScope = 'project' | 'global';

/** A global lib left out of the global pass because the project already has the same lib key (project copy wins). */
export interface ExcludedLib {
  key: string;
  reason: 'project-copy-wins';
}

export interface RulesyncAggregationResult {
  scope: AggregateScope;
  /** Libs skipped via `excludeLibKeys` (global scope only). */
  excludedLibs: ExcludedLib[];
  /** Global scope only: staged file (posix path relative to the staged .rulesync root) -> providing lib key. */
  fileSources?: Record<string, string>;
  tempRoot: string;
  rulesyncRoot: string;
  sources: RulesyncSource[];
  warnings: string[];
  generated: {
    componentRegistryPath: string;
    moduleRegistryPath: string;
    libRegistryPath: string;
    strategyRegistryPath: string;
  };
}

export interface AggregateRulesyncOptions {
  projectRoot: string;
  tempRoot?: string;
  quiet?: boolean;
  /**
   * `global` aggregates only the libs installed under the global root (never components, modules, project
   * sources or strategy rules) and ignores `projectRoot`: the root always comes from `getGlobalRoot()`.
   */
  scope?: AggregateScope;
  /** Global scope: lib keys the project already has; they are skipped and reported. */
  excludeLibKeys?: string[];
  /** Global scope: features that will be generated; decides which files are staged (default none of mcp/hooks/permissions/ignore). */
  features?: RulesyncFeature[];
}

// @intent Aggregate agents/ into subagents so rulesync emits .cursor/agents
const FEATURE_DIRS = ['rules', 'commands', 'subagents', 'agents', 'skills'] as const;
const FEATURE_FILES = ['hooks.json', 'permissions.json', '.aiignore'] as const;

// @intent The marketplace MCP server lives at the same host as the registry the project uses, so a project on a local or
// private marketplace (registry_url, THONNAS_REGISTRY_URL) gets that server instead of the hosted beta one a lib ships.
const MARKETPLACE_MCP_SERVER = 'thonnas-marketplace';
export function applyMarketplaceMcpUrl(mcpServers: Record<string, unknown>, projectRoot: string): void {
  const server = mcpServers[MARKETPLACE_MCP_SERVER] as { url?: unknown } | undefined;
  if (!server || typeof server.url !== 'string' || !/\/mcp\/?$/.test(server.url)) return;
  try {
    const registry = resolveRegistryUrlForPublish({ cwd: projectRoot });
    mcpServers[MARKETPLACE_MCP_SERVER] = { ...server, url: `${registry}/mcp` };
  } catch {
    // keep the shipped URL when no registry can be resolved
  }
}

function byNameAndPath<T extends { name: string; path: string }>(a: T, b: T): number {
  return a.name.localeCompare(b.name) || a.path.localeCompare(b.path);
}

function rulesyncSourcePath(itemPath: string): string {
  return path.join(itemPath, '.rulesync');
}

async function hasRulesyncContent(rulesyncPath: string): Promise<boolean> {
  if (!(await fs.pathExists(rulesyncPath))) return false;
  const entries = await fs.readdir(rulesyncPath);
  return entries.length > 0;
}

/** Owner of an active strategy rule, keyed by rule file basename (AC-16.5 duplicate check). */
interface StrategyRuleOwner {
  key: string;
  libKey: string;
}

interface BuiltSources {
  sources: RulesyncSource[];
  strategyRuleOwners: Map<string, StrategyRuleOwner>;
  /** Rule files of each strategy source keyed by its `rulesyncPath` (walked once by `resolveStrategyRuleSources`). */
  strategyRuleFiles: Map<string, string[]>;
}

interface DiscoveredProject {
  libs: DiscoveredLib[];
  components: DiscoveredComponent[];
  modules: DiscoveredModule[];
}

// @intent Read the project root thonnas-package.json (when present) so its strategy declarations join the active set
async function readProjectPackage(projectRoot: string, warnings: string[]): Promise<StrategyPackageRef[]> {
  const packagePath = path.join(projectRoot, 'thonnas-package.json');
  if (!(await fs.pathExists(packagePath))) return [];
  try {
    const pkg = await fs.readJson(packagePath);
    return pkg && typeof pkg === 'object' ? [{ name: pkg.name || 'project', package: pkg }] : [];
  } catch (error: any) {
    warnings.push(`Project thonnas-package.json skipped: ${packagePath.replace(/\\/g, '/')} is not valid JSON (${error.message}).`);
    return [];
  }
}

async function buildSources(projectRoot: string, discovered: DiscoveredProject, warnings: string[]): Promise<BuiltSources> {
  const { libs, components, modules } = discovered;
  const sources: RulesyncSource[] = [];
  const strategyRuleOwners = new Map<string, StrategyRuleOwner>();
  const strategyRuleFiles = new Map<string, string[]>();
  let order = 0;

  const addSource = async (
    kind: RulesyncSourceKind,
    name: string,
    itemPath: string,
    rulePrefix?: string,
  ): Promise<void> => {
    const sourcePath = rulesyncSourcePath(itemPath);
    if (!(await hasRulesyncContent(sourcePath))) return;
    sources.push({
      kind,
      name,
      path: itemPath,
      rulesyncPath: sourcePath,
      rulePrefix,
      order: order++,
    });
  };

  for (const lib of [...libs].sort((a: DiscoveredLib, b: DiscoveredLib) => {
    return a.key.localeCompare(b.key) || byNameAndPath(a, b);
  })) {
    await addSource('lib', lib.key || lib.name, lib.path, sanitizeRulePrefix(lib.key || lib.name));
  }

  // Strategy-scoped rules: after every lib (the owners) and before components/modules (the implementers), so the
  // AC-16.5 duplicate check below can skip provider copies of a contract rule. Libs/project keep their prefixes (design §11).
  const active = collectActiveStrategies([
    ...(await readProjectPackage(projectRoot, warnings)),
    ...libs.map((lib) => ({ name: lib.name, package: lib.package })),
    ...components.map((component) => ({ name: component.name, package: component.package })),
    ...modules.map((mod) => ({ name: mod.name, package: mod.package })),
  ]);
  const specs = await loadStrategySpecs(libs, warnings);
  for (const strategySource of await resolveStrategyRuleSources(active, specs, warnings)) {
    sources.push({
      kind: 'strategy',
      name: strategySource.key,
      path: strategySource.lib.path,
      rulesyncPath: strategySource.rulesyncPath,
      rulePrefix: `${STRATEGY_RULE_PREFIX}${sanitizeRulePrefix(strategySource.key)}`,
      order: order++,
      activatedBy: strategySource.activatedBy,
    });
    strategyRuleFiles.set(strategySource.rulesyncPath, strategySource.ruleFiles);
    for (const ruleFile of strategySource.ruleFiles) {
      const basename = path.basename(ruleFile);
      if (!strategyRuleOwners.has(basename)) {
        strategyRuleOwners.set(basename, { key: strategySource.key, libKey: strategySource.lib.key || strategySource.lib.name });
      }
    }
  }

  for (const component of [...components].sort(byNameAndPath)) {
    const key = component.package.thonnas.key || path.basename(component.path);
    await addSource('component', component.name, component.path, sanitizeRulePrefix(key));
  }

  for (const mod of [...modules].sort((a: DiscoveredModule, b: DiscoveredModule) => {
    return a.parentComponent.localeCompare(b.parentComponent) || byNameAndPath(a, b);
  })) {
    const parentKey = mod.parentComponent.replace(/^@thonnas\//, '');
    const moduleKey = path.basename(mod.path);
    await addSource('module', `${mod.parentComponent}:${mod.name}`, mod.path, sanitizeRulePrefix(`${parentKey}--${moduleKey}`));
  }

  // Local overrides are intentionally last so project-specific files win conflicts.
  await addSource('project', 'project-root', projectRoot);
  await addSource('project', 'project', path.join(projectRoot, 'project'));

  return { sources, strategyRuleOwners, strategyRuleFiles };
}

function sanitizeRulePrefix(value: string): string {
  return value
    .replace(/^@thonnas\//, '')
    .replace(/[\\/]+/g, '--')
    .replace(/[^a-zA-Z0-9_.-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function getRuleDestinationRelativePath(source: RulesyncSource, relativeRulePath: string): string {
  if (!source.rulePrefix) return relativeRulePath;
  const parsed = path.parse(relativeRulePath);
  if (parsed.base.startsWith(`${source.rulePrefix}--`)) return relativeRulePath;
  return path.join(parsed.dir, `${source.rulePrefix}--${parsed.base}`);
}

// @intent Copy a strategy rule with its stage banner stamped into the body; warn once when its frontmatter `strategy:` is
// missing or names another key, or when `stages:` is absent/empty (then the banner says `none`: inert, never global) (AC-17.1)
async function copyStrategyRule(source: RulesyncSource, sourceFile: string, dest: string, warnings: string[]): Promise<void> {
  const content = await fs.readFile(sourceFile, 'utf8');
  const frontmatter = readRuleFrontmatter(content);
  const file = path.relative(source.path, sourceFile).replace(/\\/g, '/');
  const activatedBy = source.activatedBy ?? source.name;
  const declared = frontmatter?.strategy;
  if (declared !== source.name) {
    warnings.push(
      declared === undefined
        ? `Strategy rule frontmatter: "${file}" declares no strategy but is activated by "${activatedBy}"`
        : `Strategy rule frontmatter: "${file}" declares strategy "${declared}" but is activated by "${activatedBy}"`,
    );
  }
  let stages = frontmatter?.stages ?? [];
  if (stages.length === 0) {
    warnings.push(
      `Strategy rule frontmatter: "${file}" declares no stages; stamped as "${STRATEGY_RULE_NO_STAGES}" (applies at no stage) for strategy "${source.name}"`,
    );
    stages = [STRATEGY_RULE_NO_STAGES];
  }
  if (await fs.pathExists(dest)) {
    warnings.push(
      `Rulesync conflict: ${dest.replace(/\\/g, '/')} overwritten by ${source.kind} "${source.name}". Later sources override earlier sources.`,
    );
  }
  await fs.ensureDir(path.dirname(dest));
  await fs.writeFile(dest, stampStrategyRuleBanner(content, source.name, stages));
}

/** Global-scope copy behavior: gate by requested features and demote root rules. */
interface GlobalCopyOptions {
  features: ReadonlySet<RulesyncFeature>;
  /** Staged path (posix, relative to the staged .rulesync root) -> lib key that provided it. */
  fileSources: Map<string, string>;
}

const FEATURE_OF_DIR: Record<(typeof FEATURE_DIRS)[number], RulesyncFeature> = {
  rules: 'rules',
  commands: 'commands',
  subagents: 'subagents',
  agents: 'subagents',
  skills: 'skills',
};

// @usecase GlobalLibSync@1.0.0
// @intent Rewrite a lib rule's `root: true` to `root: false` so rulesync never writes a global root file
export function demoteRootRule(content: string): { content: string; demoted: boolean } {
  const frontmatter = content.match(FRONTMATTER_RE);
  if (!frontmatter) return { content, demoted: false };
  const rootLine = /^(root:[ \t]*)(?:true|"true"|'true')([ \t]*)$/m;
  if (!rootLine.test(frontmatter[1])) return { content, demoted: false };
  const block = frontmatter[0].replace(rootLine, '$1false$2');
  return { content: block + content.slice(frontmatter[0].length), demoted: true };
}

async function copyRulesyncSource(
  source: RulesyncSource,
  targetRulesyncRoot: string,
  warnings: string[],
  mcpServers: Record<string, unknown>,
  strategyRuleOwners: Map<string, StrategyRuleOwner> = new Map(),
  strategyRuleFiles: Map<string, string[]> = new Map(),
  globalCopy?: GlobalCopyOptions,
): Promise<void> {
  // A strategy source contributes rules only; its folder's README and anything else stay in the lib.
  const featureDirs: readonly string[] = source.kind === 'strategy' ? ['rules'] : FEATURE_DIRS;
  for (const dirName of featureDirs) {
    if (globalCopy && !globalCopy.features.has(FEATURE_OF_DIR[dirName as (typeof FEATURE_DIRS)[number]])) continue;
    const sourceDir = path.join(source.rulesyncPath, dirName);
    if (!(await fs.pathExists(sourceDir))) continue;

    // strategy rule folders were already walked by resolveStrategyRuleSources
    const files = (source.kind === 'strategy' && strategyRuleFiles.get(source.rulesyncPath)) || await collectFiles(sourceDir);
    for (const sourceFile of files) {
      const rel = path.relative(sourceDir, sourceFile);
      if (dirName === 'rules' && (source.kind === 'component' || source.kind === 'module')) {
        const owner = strategyRuleOwners.get(path.basename(sourceFile));
        if (owner) {
          warnings.push(
            `Rulesync strategy-rule conflict: ${source.kind} "${source.name}" ships "${path.basename(sourceFile)}", which duplicates contract rule "${path.basename(sourceFile)}" of strategy "${owner.key}" (owned by lib "${owner.libKey}"); provider packages may ship provider-specific rules only — file skipped.`,
          );
          continue;
        }
      }
      const destRel = dirName === 'rules' ? getRuleDestinationRelativePath(source, rel) : rel;
      // rulesync only processes subagents/; mirror agents/ there for Cursor .cursor/agents
      const destDirName = dirName === 'agents' ? 'subagents' : dirName;
      const dest = path.join(targetRulesyncRoot, destDirName, destRel);
      globalCopy?.fileSources.set(path.join(destDirName, destRel).replace(/\\/g, '/'), source.name);
      if (source.kind === 'strategy') {
        await copyStrategyRule(source, sourceFile, dest, warnings);
        continue;
      }
      if (globalCopy && dirName === 'rules') {
        await copyGlobalRule(source, sourceFile, dest, warnings);
        continue;
      }
      await copyWithConflictWarning(source, sourceFile, dest, warnings);
    }
  }

  if (source.kind === 'strategy') return;

  if (!globalCopy || globalCopy.features.has('mcp')) {
    await mergeMcpJson(source, mcpServers, warnings);
  }

  for (const fileName of FEATURE_FILES) {
    if (globalCopy && !globalCopy.features.has(featureOfFile(fileName))) continue;
    const sourceFile = path.join(source.rulesyncPath, fileName);
    if (!(await fs.pathExists(sourceFile))) continue;
    const dest = path.join(targetRulesyncRoot, fileName);
    await copyWithConflictWarning(source, sourceFile, dest, warnings);
  }
}

function featureOfFile(fileName: (typeof FEATURE_FILES)[number]): RulesyncFeature {
  return fileName === 'hooks.json' ? 'hooks' : fileName === 'permissions.json' ? 'permissions' : 'ignore';
}

// @intent Copy a lib rule for the global pass, demoting `root: true` with a warning (AC-4.1)
async function copyGlobalRule(source: RulesyncSource, sourceFile: string, dest: string, warnings: string[]): Promise<void> {
  const raw = await fs.readFile(sourceFile, 'utf8');
  const { content, demoted } = demoteRootRule(raw);
  if (demoted) {
    const file = path.relative(source.path, sourceFile).replace(/\\/g, '/');
    warnings.push(
      `Global rule "${file}" of lib "${source.name}" declares root: true; demoted to a non-root rule so your own root instructions are never overwritten.`,
    );
  }
  if (await fs.pathExists(dest)) {
    warnings.push(
      `Rulesync conflict: ${dest.replace(/\\/g, '/')} overwritten by ${source.kind} "${source.name}". Later sources override earlier sources.`,
    );
  }
  await fs.ensureDir(path.dirname(dest));
  await fs.writeFile(dest, content);
}

async function copyWithConflictWarning(
  source: RulesyncSource,
  sourceFile: string,
  dest: string,
  warnings: string[],
): Promise<void> {
  if (await fs.pathExists(dest)) {
    const relativeDest = dest.replace(/\\/g, '/');
    warnings.push(
      `Rulesync conflict: ${relativeDest} overwritten by ${source.kind} "${source.name}". Later sources override earlier sources.`,
    );
  }
  await fs.ensureDir(path.dirname(dest));
  await fs.copy(sourceFile, dest, { overwrite: true, errorOnExist: false });
}

async function mergeMcpJson(
  source: RulesyncSource,
  mcpServers: Record<string, unknown>,
  warnings: string[],
): Promise<void> {
  const sourceFile = path.join(source.rulesyncPath, 'mcp.json');
  if (!(await fs.pathExists(sourceFile))) return;

  try {
    const content = await fs.readJson(sourceFile);
    const servers = content?.mcpServers ?? {};
    if (!servers || typeof servers !== 'object' || Array.isArray(servers)) {
      warnings.push(`Rulesync mcp.json skipped for ${source.kind} "${source.name}": expected object at mcpServers.`);
      return;
    }

    for (const [serverName, serverConfig] of Object.entries(servers)) {
      if (Object.prototype.hasOwnProperty.call(mcpServers, serverName)) {
        warnings.push(
          `Rulesync MCP conflict: server "${serverName}" overwritten by ${source.kind} "${source.name}". Later sources override earlier sources.`,
        );
      }
      mcpServers[serverName] = serverConfig;
    }
  } catch (error: any) {
    warnings.push(`Rulesync mcp.json skipped for ${source.kind} "${source.name}": ${error.message}`);
  }
}

function packageKey(pkg: { name: string; package?: any }): string {
  return pkg.package?.thonnas?.key || pkg.name.replace(/^@thonnas\//, '');
}

// @intent Wrap generated registry markdown with rulesync-required YAML frontmatter
function wrapRulesyncFrontmatter(description: string, body: string): string {
  return `---\ndescription: ${description}\n---\n\n${body}`;
}

async function generateRegistryRules(
  projectRoot: string,
  rulesyncRoot: string,
  components: DiscoveredComponent[],
  modules: DiscoveredModule[],
  libs: DiscoveredLib[],
): Promise<RulesyncAggregationResult['generated']> {
  const rulesDir = path.join(rulesyncRoot, 'rules');
  await fs.ensureDir(rulesDir);

  const componentRegistryPath = path.join(rulesDir, 'thonnas-component-registry.md');
  const moduleRegistryPath = path.join(rulesDir, 'thonnas-module-registry.md');
  const libRegistryPath = path.join(rulesDir, 'thonnas-lib-registry.md');
  const strategyRegistryPath = path.join(rulesDir, 'thonnas-strategy-registry.md');

  await fs.writeFile(componentRegistryPath, renderComponentRegistry(components));
  await fs.writeFile(moduleRegistryPath, renderModuleRegistry(modules));
  await fs.writeFile(libRegistryPath, renderLibRegistry(libs));
  await fs.writeFile(strategyRegistryPath, await renderStrategyRegistry(projectRoot, components, modules, libs));

  return {
    componentRegistryPath,
    moduleRegistryPath,
    libRegistryPath,
    strategyRegistryPath,
  };
}

function renderComponentRegistry(components: DiscoveredComponent[]): string {
  const rows = [...components].sort(byNameAndPath).map((component) => {
    const key = packageKey(component);
    const type = component.package.thonnas.component_type || 'custom';
    return `| ${key} | ${component.name} | ${component.version} | ${type} | ${component.package.thonnas.module_path || ''} |`;
  });
  return wrapRulesyncFrontmatter(
    'Generated component registry for thonnas ai sync',
    [
      '# Thonnas Component Registry',
      '',
      'Generated by `thonnas ai sync`. Use this as the authoritative list of installed components.',
      '',
      '| Key | Package | Version | Component Type | Module Path |',
      '|---|---|---|---|---|',
      ...rows,
      '',
    ].join('\n'),
  );
}

function renderModuleRegistry(modules: DiscoveredModule[]): string {
  const rows = [...modules].sort((a, b) => a.parentComponent.localeCompare(b.parentComponent) || byNameAndPath(a, b))
    .map((mod) => `| ${mod.name} | ${mod.version} | ${mod.parentComponent} | ${mod.path} |`);
  return wrapRulesyncFrontmatter(
    'Generated module registry for thonnas ai sync',
    [
      '# Thonnas Module Registry',
      '',
      'Generated by `thonnas ai sync`. Use this as the authoritative list of installed modules.',
      '',
      '| Module | Version | Parent Component | Path |',
      '|---|---|---|---|',
      ...rows,
      '',
    ].join('\n'),
  );
}

function renderLibRegistry(libs: DiscoveredLib[]): string {
  const rows = [...libs].sort((a, b) => a.key.localeCompare(b.key) || byNameAndPath(a, b))
    .map((lib) => `| ${lib.key} | ${lib.name} | ${lib.version} | ${lib.libType || ''} | ${lib.path} |`);
  return wrapRulesyncFrontmatter(
    'Generated lib registry for thonnas ai sync',
    [
      '# Thonnas Lib Registry',
      '',
      'Generated by `thonnas ai sync`. Libs provide reusable AI workflow content under `.thonnas/libs`.',
      '',
      '| Key | Package | Version | Lib Type | Path |',
      '|---|---|---|---|---|',
      ...rows,
      '',
    ].join('\n'),
  );
}

function renderGlobalLibRegistry(libs: DiscoveredLib[]): string {
  const rows = [...libs].sort((a, b) => a.key.localeCompare(b.key) || byNameAndPath(a, b))
    .map((lib) => `| ${lib.key} | ${lib.name} | ${lib.version} | ${lib.libType || ''} | ${lib.path} |`);
  return wrapRulesyncFrontmatter(
    'Generated registry of machine-wide thonnas libs',
    [
      '# Thonnas Global Lib Registry',
      '',
      'Generated by `thonnas ai sync`. These libs are installed machine-wide (`thonnas install <lib> -g`) and apply to every session.',
      '',
      '| Key | Package | Version | Lib Type | Path |',
      '|---|---|---|---|---|',
      ...rows,
      '',
    ].join('\n'),
  );
}

async function renderStrategyRegistry(
  projectRoot: string,
  components: DiscoveredComponent[],
  modules: DiscoveredModule[],
  libs: DiscoveredLib[],
): Promise<string> {
  const strategyRows: string[] = [];
  const roots = [
    { type: 'project', name: 'project', path: projectRoot },
    ...components.map((component) => ({ type: 'component', name: component.name, path: component.path })),
    ...modules.map((mod) => ({ type: 'module', name: mod.name, path: mod.path })),
    ...libs.map((lib) => ({ type: 'lib', name: lib.name, path: lib.path })),
  ];

  for (const root of roots) {
    const strategiesDir = path.join(root.path, 'docs', 'rules', 'strategies');
    if (!(await fs.pathExists(strategiesDir))) continue;
    for (const filePath of await collectFiles(strategiesDir)) {
      if (!/\.(md|mdx)$/i.test(filePath)) continue;
      strategyRows.push(`| ${root.type} | ${root.name} | ${path.relative(root.path, filePath).replace(/\\/g, '/')} |`);
    }
  }

  return wrapRulesyncFrontmatter(
    'Generated strategy registry for thonnas ai sync',
    [
      '# Thonnas Strategy Registry',
      '',
      'Generated by `thonnas ai sync`. Strategy documents are discovered from `docs/rules/strategies`.',
      '',
      '| Source Type | Source | Strategy Path |',
      '|---|---|---|',
      ...strategyRows.sort(),
      '',
    ].join('\n'),
  );
}

// @usecase GlobalLibSync@1.0.0
// @intent Aggregate only the machine-wide libs (minus libs the project has) for the global rulesync pass
async function aggregateGlobalSources(options: AggregateRulesyncOptions): Promise<RulesyncAggregationResult> {
  // @intent The global pass takes its root from getGlobalRoot() only, never options.projectRoot (L-8)
  const globalRoot = path.resolve(getGlobalRoot());
  const tempRoot = options.tempRoot ?? path.join(globalRoot, '.thonnas', 'tmp', `rulesync-${Date.now()}`);
  const rulesyncRoot = path.join(tempRoot, '.rulesync');
  const warnings: string[] = [];
  const features = new Set<RulesyncFeature>(options.features ?? ['rules', 'commands', 'skills', 'subagents']);

  await fs.remove(tempRoot);
  await fs.ensureDir(rulesyncRoot);

  const allLibs = await discoverLibs(globalRoot);
  const excluded = new Set(options.excludeLibKeys ?? []);
  const libs = allLibs.filter((lib) => !excluded.has(lib.key));
  const excludedLibs: ExcludedLib[] = allLibs
    .filter((lib) => excluded.has(lib.key))
    .map((lib) => ({ key: lib.key, reason: 'project-copy-wins' as const }));
  for (const entry of excludedLibs) {
    // not info: the skip is reported in the result and by the commands, and info lines would pollute --json output
    Logger.debug(`Skipping global lib "${entry.key}": the project has its own copy (project copy wins).`);
  }

  // scripts/ai-sync.sh needs a project layout; it is never run for the global pass
  for (const unit of await discoverAiSyncScriptUnits(libs, [], [])) {
    warnings.push(`Global lib "${unit.label}" ships scripts/ai-sync.sh; it is not run for global libs (it needs a project).`);
  }

  const sources: RulesyncSource[] = [];
  let order = 0;
  for (const lib of [...libs].sort((a, b) => a.key.localeCompare(b.key) || byNameAndPath(a, b))) {
    const rulesyncPath = rulesyncSourcePath(lib.path);
    if (!(await hasRulesyncContent(rulesyncPath))) continue;
    sources.push({
      kind: 'lib',
      name: lib.key || lib.name,
      path: lib.path,
      rulesyncPath,
      rulePrefix: sanitizeRulePrefix(lib.key || lib.name),
      order: order++,
    });
  }

  const mcpServers: Record<string, unknown> = {};
  const fileSources = new Map<string, string>();
  for (const source of sources) {
    await copyRulesyncSource(source, rulesyncRoot, warnings, mcpServers, new Map(), new Map(), { features, fileSources });
  }

  if (features.has('mcp')) {
    await fs.writeJson(path.join(rulesyncRoot, 'mcp.json'), { mcpServers }, { spaces: 2 });
  }
  if (features.has('ignore') && !(await fs.pathExists(path.join(rulesyncRoot, '.aiignore')))) {
    await fs.writeFile(path.join(rulesyncRoot, '.aiignore'), '');
  }
  if (features.has('hooks') && !(await fs.pathExists(path.join(rulesyncRoot, 'hooks.json')))) {
    await fs.writeJson(path.join(rulesyncRoot, 'hooks.json'), { hooks: {} }, { spaces: 2 });
  }
  if (features.has('permissions') && !(await fs.pathExists(path.join(rulesyncRoot, 'permissions.json')))) {
    await fs.writeJson(path.join(rulesyncRoot, 'permissions.json'), { permission: {} }, { spaces: 2 });
  }

  // Only one registry rule exists for the global pass; project registries make no sense without a project
  let libRegistryPath = '';
  if (features.has('rules')) {
    const rulesDir = path.join(rulesyncRoot, 'rules');
    await fs.ensureDir(rulesDir);
    libRegistryPath = path.join(rulesDir, 'thonnas-global-lib-registry.md');
    await fs.writeFile(libRegistryPath, renderGlobalLibRegistry(libs));
  }

  for (const warning of warnings) {
    Logger.warn(warning);
  }

  return {
    scope: 'global',
    excludedLibs,
    fileSources: Object.fromEntries(fileSources),
    tempRoot,
    rulesyncRoot,
    sources,
    warnings,
    generated: { componentRegistryPath: '', moduleRegistryPath: '', libRegistryPath, strategyRegistryPath: '' },
  };
}

export async function aggregateRulesyncSources(
  options: AggregateRulesyncOptions,
): Promise<RulesyncAggregationResult> {
  if (options.scope === 'global') {
    return aggregateGlobalSources(options);
  }
  const projectRoot = path.resolve(options.projectRoot);
  const tempRoot = options.tempRoot ?? path.join(projectRoot, '.thonnas', 'tmp', `rulesync-${Date.now()}`);
  const rulesyncRoot = path.join(tempRoot, '.rulesync');
  const warnings: string[] = [];

  await fs.remove(tempRoot);
  await fs.ensureDir(rulesyncRoot);

  const { components, modules, libs } = await discoverAll(projectRoot);

  const aiSyncScriptUnits = await discoverAiSyncScriptUnits(libs, components, modules);
  await runAiSyncScripts(projectRoot, aiSyncScriptUnits, { quiet: options.quiet ?? false });

  const { sources, strategyRuleOwners, strategyRuleFiles } = await buildSources(projectRoot, { libs, components, modules }, warnings);
  const mcpServers: Record<string, unknown> = {};

  for (const source of sources) {
    await copyRulesyncSource(source, rulesyncRoot, warnings, mcpServers, strategyRuleOwners, strategyRuleFiles);
  }

  applyMarketplaceMcpUrl(mcpServers, projectRoot);
  await fs.writeJson(path.join(rulesyncRoot, 'mcp.json'), { mcpServers }, { spaces: 2 });
  if (!(await fs.pathExists(path.join(rulesyncRoot, '.aiignore')))) {
    await fs.writeFile(path.join(rulesyncRoot, '.aiignore'), '');
  }
  if (!(await fs.pathExists(path.join(rulesyncRoot, 'hooks.json')))) {
    await fs.writeJson(path.join(rulesyncRoot, 'hooks.json'), { hooks: {} }, { spaces: 2 });
  }
  if (!(await fs.pathExists(path.join(rulesyncRoot, 'permissions.json')))) {
    await fs.writeJson(path.join(rulesyncRoot, 'permissions.json'), { permission: {} }, { spaces: 2 });
  }

  const generated = await generateRegistryRules(projectRoot, rulesyncRoot, components, modules, libs);

  for (const warning of warnings) {
    Logger.warn(warning);
  }

  return {
    scope: 'project',
    excludedLibs: [],
    tempRoot,
    rulesyncRoot,
    sources,
    warnings,
    generated,
  };
}

