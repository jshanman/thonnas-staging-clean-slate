import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';

const CLI_ROOT = path.resolve(__dirname, '../..');
const DIST_BIN = path.join(CLI_ROOT, 'dist', 'bin', 'thonnas.js');
const describeIfDist = fs.existsSync(DIST_BIN) ? describe : describe.skip;

describeIfDist('Integration: AI Sync dist smoke', () => {
  let projectRoot: string;

  beforeEach(async () => {
    projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-ai-sync-dist-'));
    await fs.writeJson(path.join(projectRoot, 'thonnas-package.json'), {
      name: 'dist-smoke',
      version: '1.0.0',
      thonnas: { package_type: 'project' },
    }, { spaces: 2 });
    await fs.ensureDir(path.join(projectRoot, '.rulesync', 'commands'));
    await fs.writeFile(
      path.join(projectRoot, '.rulesync', 'commands', 'dist-smoke.md'),
      ['---', 'description: Dist smoke command', '---', '', '# Dist smoke command', ''].join('\n'),
    );
  });

  afterEach(async () => {
    await fs.remove(projectRoot);
  });

  it('runs embedded rulesync generation through the built CLI bin', async () => {
    const result = spawnSync(
      'node',
      [DIST_BIN, '--quiet', 'ai', 'sync'],
      { cwd: projectRoot, encoding: 'utf8' },
    );

    expect(result.status).toBe(0);
    const cursorFiles = await collectFiles(path.join(projectRoot, '.cursor'));
    const content = (await Promise.all(cursorFiles.map((file) => fs.readFile(file, 'utf8')))).join('\n');
    expect(content).toContain('Dist smoke command');
    await expect(fs.readFile(path.join(projectRoot, 'AGENTS.md'), 'utf8')).resolves.toContain('Thonnas Component Registry');
    await expect(fs.readFile(path.join(projectRoot, 'CLAUDE.md'), 'utf8')).resolves.toContain('Read and follow `AGENTS.md`');
  }, 30000);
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

