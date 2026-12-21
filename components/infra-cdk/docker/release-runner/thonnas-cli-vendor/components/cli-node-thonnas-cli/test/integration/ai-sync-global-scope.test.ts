/**
 * Machine-wide libs never change project behavior except through the documented global pass (FEAT-017 AC-5.4).
 */
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { describeIfDist } from '../helpers/global-rulesync-runner';

const DIST_BIN = path.resolve(__dirname, '../..', 'dist', 'bin', 'thonnas.js');

async function addLib(root: string, key: string): Promise<void> {
  const lib = path.join(root, '.thonnas', 'libs', key);
  await fs.outputJson(path.join(lib, 'thonnas-package.json'), { name: `@thonnas/${key}`, version: '1.0.0', thonnas: { package_type: 'lib', key, lib_type: 'sdk' } });
  await fs.outputFile(path.join(lib, '.rulesync', 'commands', `${key}.md`), `---\ndescription: ${key}\n---\n\n${key}\n`);
}

describeIfDist('Integration: project scope ignores machine-wide libs (built CLI)', () => {
  let tmp: string;
  let project: string;
  let home: string;

  const run = (args: string[]) =>
    spawnSync('node', [DIST_BIN, ...args], { cwd: project, encoding: 'utf8', env: { ...process.env, THONNAS_GLOBAL_HOME: home, THONNAS_SKIP_UPDATE_NOTIFIER: 'true' } });

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-ai-sync-scope-'));
    project = path.join(tmp, 'project');
    home = path.join(tmp, 'home');
    await fs.outputJson(path.join(project, 'thonnas-package.json'), { name: 'p', version: '1.0.0', thonnas: { package_type: 'project' } });
    await addLib(project, 'proj-lib');
    await addLib(home, 'global-lib');
    spawnSync('git', ['init', '-q'], { cwd: project }); // project-scope `lib list` requires a git repository
  });

  afterEach(async () => {
    await fs.remove(tmp);
  });

  it('`lib list` shows only the project libs; `lib list -g` shows only the machine-wide ones', () => {
    const projectList = JSON.parse(run(['lib', 'list', '--json']).stdout);
    expect(projectList.map((lib: { key: string }) => lib.key)).toEqual(['proj-lib']);

    const globalList = JSON.parse(run(['lib', 'list', '-g', '--json']).stdout);
    expect(globalList.libs.map((lib: { key: string }) => lib.key)).toEqual(['global-lib']);
  });

  it('a project `ai sync --no-global` never reads or writes the machine-wide lib', async () => {
    const result = run(['--json', 'ai', 'sync', '--no-global']);
    const json = JSON.parse(result.stdout.trim().split('\n').pop() as string);

    expect(json.sources.map((s: { name: string }) => s.name)).toEqual(['proj-lib', 'project-root'].filter((n) => n === 'proj-lib'));
    expect(await fs.pathExists(path.join(home, '.claude'))).toBe(false);
    expect(await fs.pathExists(path.join(project, '.cursor', 'commands', 'global-lib.md'))).toBe(false);
  });

  it('even with the global pass the machine-wide lib is never copied into the project', async () => {
    run(['ai', 'sync']);
    expect(await fs.pathExists(path.join(project, '.cursor', 'commands', 'global-lib.md'))).toBe(false);
    expect(await fs.pathExists(path.join(project, '.cursor', 'commands', 'proj-lib.md'))).toBe(true);
    expect(await fs.pathExists(path.join(home, '.claude', 'commands', 'global-lib.md'))).toBe(true);
  });
});

