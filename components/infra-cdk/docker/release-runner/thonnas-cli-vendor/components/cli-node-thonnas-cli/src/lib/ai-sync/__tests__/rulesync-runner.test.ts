import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { runAiRulesync } from '../rulesync-runner';

describe('rulesync runner', () => {
  let projectRoot: string;

  beforeEach(async () => {
    projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-rulesync-runner-'));
    await fs.writeJson(path.join(projectRoot, 'thonnas-package.json'), {
      name: 'test-project',
      version: '1.0.0',
      thonnas: { package_type: 'project' },
    });
  });

  afterEach(async () => {
    await fs.remove(projectRoot);
  });

  async function writeInstalledLibCommand(commandName = 'component-extract'): Promise<void> {
    const libRoot = path.join(projectRoot, '.thonnas', 'libs', 'sdk-thonnas');
    await fs.ensureDir(libRoot);
    await fs.writeJson(path.join(libRoot, 'thonnas-package.json'), {
      name: '@thonnas/sdk-thonnas',
      version: '0.1.0',
      thonnas: {
        package_type: 'lib',
        key: 'sdk-thonnas',
      },
    }, { spaces: 2 });
    await fs.outputFile(
      path.join(libRoot, '.rulesync', 'commands', `${commandName}.md`),
      `# ${commandName}\n\nGenerated from installed lib.\n`,
    );
  }

  it('cleans temporary aggregated .rulesync workspace when generation fails', async () => {
    await expect(runAiRulesync({
      projectRoot,
      targets: ['cursor'],
      quiet: true,
      rulesyncGenerate: jest.fn().mockRejectedValue(new Error('generation failed')),
    })).rejects.toThrow();

    const tmpRoot = path.join(projectRoot, '.thonnas', 'tmp');
    const entries = (await fs.pathExists(tmpRoot)) ? await fs.readdir(tmpRoot) : [];
    expect(entries.filter((entry) => entry.startsWith('rulesync-'))).toEqual([]);
  });

  it('stages project-root rulesync.jsonc inside the aggregate input root', async () => {
    await fs.writeFile(path.join(projectRoot, 'rulesync.jsonc'), '{\n  "targets": ["cursor"]\n}\n');

    const generate = jest.fn(async (options: Record<string, unknown>) => {
      const configPath = options.configPath as string;
      expect(configPath).toContain(path.join('.thonnas', 'tmp'));
      expect(configPath).not.toBe(path.join(projectRoot, 'rulesync.jsonc'));
      await expect(fs.readFile(configPath, 'utf8')).resolves.toContain('"targets"');
      return {
        rulesCount: 0,
        commandsCount: 0,
        subagentsCount: 0,
        skillsCount: 0,
      };
    });

    await runAiRulesync({
      projectRoot,
      targets: ['cursor'],
      quiet: true,
      rulesyncGenerate: generate,
    });

    expect(generate).toHaveBeenCalledWith(expect.objectContaining({
      inputRoot: expect.stringContaining(path.join('.thonnas', 'tmp')),
      outputRoots: [projectRoot],
      targets: ['cursor'],
    }));
  });

  it('reports effective default targets consistently', async () => {
    const result = await runAiRulesync({
      projectRoot,
      quiet: true,
      rulesyncGenerate: jest.fn().mockResolvedValue({
        rulesCount: 0,
        commandsCount: 0,
        subagentsCount: 0,
        skillsCount: 0,
      }),
    });

    expect(result.targets).toEqual(['agentsmd', 'cursor']);
  });

  it('renders installed lib commands into Cursor output', async () => {
    await fs.writeFile(path.join(projectRoot, 'rulesync.jsonc'), '{\n  "targets": ["agentsmd"]\n}\n');
    await writeInstalledLibCommand('component-extract');

    const generate = jest.fn(async (options: Record<string, unknown>) => {
      const inputRoot = options.inputRoot as string;
      const outputRoot = (options.outputRoots as string[])[0];
      const sourceCommandsDir = path.join(inputRoot, '.rulesync', 'commands');
      const targetCommandsDir = path.join(outputRoot, '.cursor', 'commands');
      await fs.ensureDir(targetCommandsDir);
      const commands = await fs.readdir(sourceCommandsDir);
      for (const command of commands) {
        await fs.copy(path.join(sourceCommandsDir, command), path.join(targetCommandsDir, command));
      }
      return {
        rulesCount: 0,
        commandsCount: commands.length,
        subagentsCount: 0,
        skillsCount: 0,
      };
    });

    const result = await runAiRulesync({
      projectRoot,
      targets: ['cursor'],
      quiet: true,
      rulesyncGenerate: generate,
    });

    expect(result.targets).toEqual(['cursor']);
    await expect(fs.pathExists(path.join(projectRoot, '.cursor', 'commands', 'component-extract.md'))).resolves.toBe(true);
    await expect(fs.readFile(path.join(projectRoot, '.cursor', 'commands', 'component-extract.md'), 'utf8')).resolves.toContain(
      'Generated from installed lib.',
    );
  });
});

