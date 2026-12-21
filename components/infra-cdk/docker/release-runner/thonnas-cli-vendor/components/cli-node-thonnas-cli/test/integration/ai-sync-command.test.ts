import * as fs from 'fs-extra';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { TestWorkspace } from '../helpers/test-workspace';

const CLI_ROOT = path.resolve(__dirname, '../..');
const DIST_BIN = path.join(CLI_ROOT, 'dist', 'bin', 'thonnas.js');
const describeIfDist = fs.existsSync(DIST_BIN) ? describe : describe.skip;

describeIfDist('Integration: AI Sync Command', () => {
  let workspace: TestWorkspace;
  let projectRoot: string;

  beforeEach(async () => {
    workspace = await TestWorkspace.create({ withGit: true, gitIgnoreEntries: ['.thonnas/'] });
    projectRoot = workspace.path;

    await fs.writeJson(path.join(projectRoot, 'thonnas-package.json'), {
      name: 'test-project',
      version: '1.0.0',
      thonnas: { package_type: 'project' },
    }, { spaces: 2 });

    await fs.ensureDir(path.join(projectRoot, '.thonnas', 'libs', 'sdk-thonnas', '.rulesync', 'commands'));
    await fs.writeJson(path.join(projectRoot, '.thonnas', 'libs', 'sdk-thonnas', 'thonnas-package.json'), {
      name: '@thonnas/sdk-thonnas',
      version: '1.0.0',
      thonnas: { package_type: 'lib', key: 'sdk-thonnas', lib_type: 'sdk' },
    }, { spaces: 2 });
    await fs.writeFile(
      path.join(projectRoot, '.thonnas', 'libs', 'sdk-thonnas', '.rulesync', 'commands', 'publisher.md'),
      ['---', 'description: Publisher workflow', '---', '', '# Publisher command from lib', ''].join('\n'),
    );

    await fs.ensureDir(path.join(projectRoot, 'components', 'api', '.rulesync', 'rules'));
    await fs.writeJson(path.join(projectRoot, 'components', 'api', 'thonnas-package.json'), {
      name: '@thonnas/api',
      version: '1.0.0',
      thonnas: { package_type: 'component', component_type: 'api', module_path: 'modules' },
    }, { spaces: 2 });
    await fs.writeFile(
      path.join(projectRoot, 'components', 'api', '.rulesync', 'rules', 'api.md'),
      ['---', 'description: API component rule', '---', '', '# API component rule', ''].join('\n'),
    );
  });

  afterEach(async () => {
    await workspace.cleanup();
  });

  async function collectFiles(dir: string): Promise<string[]> {
    if (!(await fs.pathExists(dir))) return [];
    const files: string[] = [];
    const visit = async (current: string): Promise<void> => {
      const entries = await fs.readdir(current, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(current, entry.name);
        if (entry.isDirectory()) {
          await visit(fullPath);
        } else {
          files.push(fullPath);
        }
      }
    };
    await visit(dir);
    return files;
  }

  it('generates Cursor files and includes installed lib .rulesync commands', async () => {
    const result = spawnSync(
      'node',
      [DIST_BIN, '--quiet', 'ai', 'sync'],
      { cwd: projectRoot, encoding: 'utf8' },
    );
    expect(result.status).toBe(0);

    const cursorFiles = await collectFiles(path.join(projectRoot, '.cursor'));
    expect(cursorFiles.length).toBeGreaterThan(0);

    const cursorContent = (await Promise.all(cursorFiles.map((file) => fs.readFile(file, 'utf8')))).join('\n');
    expect(cursorContent).toContain('Publisher command from lib');
    expect(cursorContent).toContain('Thonnas Component Registry');
    await expect(fs.readFile(path.join(projectRoot, 'AGENTS.md'), 'utf8')).resolves.toContain('Thonnas Component Registry');
    await expect(fs.readFile(path.join(projectRoot, 'CLAUDE.md'), 'utf8')).resolves.toContain('Read and follow `AGENTS.md`');

    const tmpRoot = path.join(projectRoot, '.thonnas', 'tmp');
    const tmpEntries = (await fs.pathExists(tmpRoot)) ? await fs.readdir(tmpRoot) : [];
    expect(tmpEntries.filter((entry) => entry.startsWith('rulesync-'))).toEqual([]);
  }, 30000);
});

