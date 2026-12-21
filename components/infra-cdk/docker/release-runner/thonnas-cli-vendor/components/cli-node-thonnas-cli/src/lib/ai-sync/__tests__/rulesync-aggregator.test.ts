import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { aggregateRulesyncSources } from '../rulesync-aggregator';

describe('rulesync aggregator', () => {
  let projectRoot: string;

  beforeEach(async () => {
    projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-rulesync-'));
    await fs.ensureDir(path.join(projectRoot, '.thonnas', 'libs', 'sdk'));
    await fs.ensureDir(path.join(projectRoot, 'components', 'api', 'modules', 'tm-health'));

    await fs.writeJson(path.join(projectRoot, 'thonnas-package.json'), {
      name: 'test-project',
      version: '1.0.0',
      thonnas: { package_type: 'project' },
    });
    await fs.writeJson(path.join(projectRoot, '.thonnas', 'libs', 'sdk', 'thonnas-package.json'), {
      name: '@thonnas/sdk-thonnas',
      version: '1.0.0',
      thonnas: { package_type: 'lib', key: 'sdk' },
    });
    await fs.writeJson(path.join(projectRoot, 'components', 'api', 'thonnas-package.json'), {
      name: '@thonnas/api',
      version: '1.0.0',
      thonnas: { package_type: 'component', component_type: 'api', module_path: 'modules' },
    });
    await fs.writeJson(path.join(projectRoot, 'components', 'api', 'modules', 'tm-health', 'thonnas-package.json'), {
      name: '@thonnas/tm-health',
      version: '1.0.0',
      thonnas: { package_type: 'module' },
    });

    await writeRulesyncCommand(path.join(projectRoot, '.thonnas', 'libs', 'sdk'), 'shared', 'lib');
    await writeRulesyncCommand(path.join(projectRoot, 'components', 'api'), 'shared', 'component');
    await writeRulesyncCommand(path.join(projectRoot, 'components', 'api', 'modules', 'tm-health'), 'shared', 'module');
    await writeRulesyncCommand(projectRoot, 'shared', 'project');
    await writeRulesyncCommand(path.join(projectRoot, '.thonnas', 'libs', 'sdk'), 'lib-only', 'lib only');
    await writeRulesyncRule(path.join(projectRoot, 'components', 'api'), 'api-rule', '# API rule');
    await writeRulesyncRule(path.join(projectRoot, 'components', 'api', 'modules', 'tm-health'), 'module-rule', '# Module rule');
  });

  afterEach(async () => {
    await fs.remove(projectRoot);
  });

  async function writeRulesyncCommand(root: string, name: string, body: string): Promise<void> {
    const commandPath = path.join(root, '.rulesync', 'commands', `${name}.md`);
    await fs.ensureDir(path.dirname(commandPath));
    await fs.writeFile(commandPath, body);
  }

  async function writeRulesyncRule(root: string, name: string, body: string): Promise<void> {
    const rulePath = path.join(root, '.rulesync', 'rules', `${name}.md`);
    await fs.ensureDir(path.dirname(rulePath));
    await fs.writeFile(rulePath, body);
  }

  it('aggregates libs, components, modules, then project overrides deterministically', async () => {
    const result = await aggregateRulesyncSources({
      projectRoot,
      tempRoot: path.join(projectRoot, '.thonnas', 'tmp', 'rulesync-test'),
    });

    expect(result.sources.map((source) => source.kind)).toEqual(['lib', 'component', 'module', 'project']);
    expect(result.warnings).toHaveLength(3);
    await expect(fs.readFile(path.join(result.rulesyncRoot, 'commands', 'shared.md'), 'utf8')).resolves.toBe('project');
    await expect(fs.readFile(path.join(result.rulesyncRoot, 'commands', 'lib-only.md'), 'utf8')).resolves.toBe('lib only');
    await expect(fs.pathExists(path.join(result.rulesyncRoot, 'rules', 'api--api-rule.md'))).resolves.toBe(true);
    await expect(fs.pathExists(path.join(result.rulesyncRoot, 'rules', 'api--tm-health--module-rule.md'))).resolves.toBe(true);
  });

  it('generates registry files without aggregating thonnas prompts', async () => {
    const result = await aggregateRulesyncSources({
      projectRoot,
      tempRoot: path.join(projectRoot, '.thonnas', 'tmp', 'rulesync-test'),
    });

    await expect(fs.pathExists(result.generated.componentRegistryPath)).resolves.toBe(true);
    await expect(fs.pathExists(result.generated.moduleRegistryPath)).resolves.toBe(true);
    await expect(fs.pathExists(result.generated.libRegistryPath)).resolves.toBe(true);
    await expect(fs.pathExists(path.join(projectRoot, '.thonnas', 'ai', 'prompt-manifest.json'))).resolves.toBe(false);
  });

  it('merges mcp.json files with later source override warnings', async () => {
    await fs.writeJson(path.join(projectRoot, '.thonnas', 'libs', 'sdk', '.rulesync', 'mcp.json'), {
      mcpServers: {
        shared: { command: 'lib' },
        libOnly: { command: 'lib-only' },
      },
    });
    await fs.writeJson(path.join(projectRoot, 'components', 'api', '.rulesync', 'mcp.json'), {
      mcpServers: {
        shared: { command: 'component' },
      },
    });

    const result = await aggregateRulesyncSources({
      projectRoot,
      tempRoot: path.join(projectRoot, '.thonnas', 'tmp', 'rulesync-test'),
    });

    const merged = await fs.readJson(path.join(result.rulesyncRoot, 'mcp.json'));
    expect(merged.mcpServers.shared.command).toBe('component');
    expect(merged.mcpServers.libOnly.command).toBe('lib-only');
    expect(result.warnings).toEqual(expect.arrayContaining([
      expect.stringContaining('Rulesync MCP conflict: server "shared"'),
    ]));
  });

  it('runs each package scripts/ai-sync.sh before copying rulesync sources', async () => {
    const sdkRoot = path.join(projectRoot, '.thonnas', 'libs', 'sdk');
    const scriptPath = path.join(sdkRoot, 'scripts', 'ai-sync.sh');
    await fs.ensureDir(path.dirname(scriptPath));
    await fs.writeFile(
      scriptPath,
      `#!/usr/bin/env bash
set -e
mkdir -p "$THONNAS_PROJECT_ROOT/.thonnas/libs/sdk/.rulesync/rules"
echo "# generated by ai-sync.sh for $THONNAS_PROJECT_ROOT" > "$THONNAS_PROJECT_ROOT/.thonnas/libs/sdk/.rulesync/rules/hook-generated.md"
`,
    );

    const result = await aggregateRulesyncSources({
      projectRoot,
      tempRoot: path.join(projectRoot, '.thonnas', 'tmp', 'rulesync-test'),
    });

    const generatedPath = path.join(result.rulesyncRoot, 'rules', 'sdk--hook-generated.md');
    await expect(fs.pathExists(generatedPath)).resolves.toBe(true);
    await expect(fs.readFile(generatedPath, 'utf8')).resolves.toContain('generated by ai-sync.sh');
  });
});

