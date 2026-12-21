import * as fs from 'fs-extra';
import * as path from 'path';
import { Logger } from '../logger';
import {
  DiscoveredComponent,
  DiscoveredLib,
  DiscoveredModule,
  discoverAll,
} from '../discovery';
import { discoverAiSyncScriptUnits, runAiSyncScripts } from './ai-sync-script-runner';

export type RulesyncSourceKind = 'lib' | 'component' | 'module' | 'project';

export interface RulesyncSource {
  kind: RulesyncSourceKind;
  name: string;
  path: string;
  rulesyncPath: string;
  rulePrefix?: string;
  order: number;
}

export interface RulesyncAggregationResult {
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
}

// @intent Aggregate agents/ into subagents so rulesync emits .cursor/agents
const FEATURE_DIRS = ['rules', 'commands', 'subagents', 'agents', 'skills'] as const;
const FEATURE_FILES = ['hooks.json', 'permissions.json', '.aiignore'] as const;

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

async function buildSources(projectRoot: string): Promise<RulesyncSource[]> {
  const { libs, components, modules } = await discoverAll(projectRoot);
  const sources: RulesyncSource[] = [];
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

  for (const component of [...components].sort(byNameAndPath)) {
    const key = component.package.thonnas.key || path.basename(component.path);
    await addSource('component', component.name, component.path, key === 'pm-thonnas' ? undefined : sanitizeRulePrefix(key));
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

  return sources;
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

async function copyRulesyncSource(
  source: RulesyncSource,
  targetRulesyncRoot: string,
  warnings: string[],
  mcpServers: Record<string, unknown>,
): Promise<void> {
  for (const dirName of FEATURE_DIRS) {
    const sourceDir = path.join(source.rulesyncPath, dirName);
    if (!(await fs.pathExists(sourceDir))) continue;

    const files = await collectFiles(sourceDir);
    for (const sourceFile of files) {
      const rel = path.relative(sourceDir, sourceFile);
      const destRel = dirName === 'rules' ? getRuleDestinationRelativePath(source, rel) : rel;
      // rulesync only processes subagents/; mirror agents/ there for Cursor .cursor/agents
      const destDirName = dirName === 'agents' ? 'subagents' : dirName;
      const dest = path.join(targetRulesyncRoot, destDirName, destRel);
      await copyWithConflictWarning(source, sourceFile, dest, warnings);
    }
  }

  await mergeMcpJson(source, mcpServers, warnings);

  for (const fileName of FEATURE_FILES) {
    const sourceFile = path.join(source.rulesyncPath, fileName);
    if (!(await fs.pathExists(sourceFile))) continue;
    const dest = path.join(targetRulesyncRoot, fileName);
    await copyWithConflictWarning(source, sourceFile, dest, warnings);
  }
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

async function collectFiles(directory: string): Promise<string[]> {
  const files: string[] = [];
  const visit = async (dir: string): Promise<void> => {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await visit(fullPath);
      } else if (entry.isFile()) {
        files.push(fullPath);
      }
    }
  };
  await visit(directory);
  return files;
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

export async function aggregateRulesyncSources(
  options: AggregateRulesyncOptions,
): Promise<RulesyncAggregationResult> {
  const projectRoot = path.resolve(options.projectRoot);
  const tempRoot = options.tempRoot ?? path.join(projectRoot, '.thonnas', 'tmp', `rulesync-${Date.now()}`);
  const rulesyncRoot = path.join(tempRoot, '.rulesync');
  const warnings: string[] = [];

  await fs.remove(tempRoot);
  await fs.ensureDir(rulesyncRoot);

  const { components, modules, libs } = await discoverAll(projectRoot);

  const aiSyncScriptUnits = await discoverAiSyncScriptUnits(libs, components, modules);
  await runAiSyncScripts(projectRoot, aiSyncScriptUnits, { quiet: options.quiet ?? false });

  const sources = await buildSources(projectRoot);
  const mcpServers: Record<string, unknown> = {};

  for (const source of sources) {
    await copyRulesyncSource(source, rulesyncRoot, warnings, mcpServers);
  }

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
    tempRoot,
    rulesyncRoot,
    sources,
    warnings,
    generated,
  };
}

