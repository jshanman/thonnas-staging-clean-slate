/**
 * Real-git test: `component build` for a component that lives in a subfolder of a project repo.
 * Only ConfigManager and the output channels are mocked; git, the baseline snapshot and the
 * package generator are real (FEAT-014 phase 3, AC-6.1, AC-6.4).
 */

import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';

jest.mock('../../../lib/config-manager');
jest.mock('../../../lib/mode-guard');
jest.mock('../../../lib/git-validator');
jest.mock('../../../lib/lock-manager');
jest.mock('../../../lib/logger');
jest.mock('../../../lib/output-formatter');

import { ConfigManager } from '../../../lib/config-manager';
import { OutputFormatter } from '../../../lib/output-formatter';
import { ModeGuard } from '../../../lib/mode-guard';
import { ComponentBuildCommand } from '../build';

const mockedConfig = ConfigManager as jest.Mocked<typeof ConfigManager>;
const mockedOutput = OutputFormatter as jest.Mocked<typeof OutputFormatter>;
const MockedModeGuard = ModeGuard as jest.MockedClass<typeof ModeGuard>;

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

describe('component build against a subfolder component (real git)', () => {
  let repo: string;
  let componentDir: string;
  let stderr: jest.SpyInstance;

  async function writeVersion(version: string, body: string): Promise<void> {
    await fs.writeJson(path.join(componentDir, 'thonnas-package.json'), {
      name: '@acme/api-x',
      version,
      thonnas: { package_type: 'component' },
    });
    await fs.writeFile(path.join(componentDir, 'src', 'a.ts'), body);
  }

  function commit(message: string, tag?: string): void {
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', message);
    if (tag) git(repo, 'tag', tag);
  }

  beforeEach(async () => {
    jest.resetAllMocks();
    process.exitCode = undefined as unknown as number;
    stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);

    repo = await fs.mkdtemp(path.join(os.tmpdir(), 'comp-baseline-'));
    componentDir = path.join(repo, 'components', 'api-x');
    await fs.mkdirp(path.join(componentDir, 'src'));
    git(repo, 'init', '-q');
    git(repo, 'config', 'user.email', 't@t.com');
    git(repo, 'config', 'user.name', 't');
    git(repo, 'config', 'commit.gpgsign', 'false');
    git(repo, 'config', 'core.autocrlf', 'false');
    await fs.writeFile(path.join(repo, '.gitignore'), '.thonnas/\ndist/\n');
    await fs.mkdirp(path.join(repo, '.thonnas'));

    MockedModeGuard.prototype.requireWorkspaceMode = jest.fn().mockResolvedValue(undefined);
    (mockedConfig.getProjectRoot as jest.Mock).mockResolvedValue(repo);
  });

  afterEach(async () => {
    stderr.mockRestore();
    await fs.remove(repo);
    process.exitCode = undefined as unknown as number;
  });

  const baseOpts = { yes: true, json: true };
  const buildOpts = { noModuleRemoval: true, skipValidation: true };

  // @intent Fail with the command's own error text instead of a bare exit code mismatch
  function expectSuccess(): void {
    const errors = mockedOutput.error.mock.calls.map((c) => String(c[0])).join(' | ');
    expect({ exitCode: process.exitCode, errors }).toEqual({ exitCode: 0, errors: '' });
  }

  function lastJson(): any {
    const calls = mockedOutput.success.mock.calls;
    return calls[calls.length - 1][1];
  }

  it('diffs against the previous tag, removes the snapshot and leaves no sibling folder', async () => {
    await writeVersion('0.1.0', 'export const a = 1;\n');
    commit('v1', '0.1.0');
    await writeVersion('0.2.0', 'export const a = 2;\n');
    commit('v2');

    await new ComponentBuildCommand(baseOpts, componentDir, buildOpts).execute();

    expectSuccess();
    const out = lastJson();
    expect(out.fromVersion).toBe('0.1.0');
    expect(out.updatePatchCount).toBeGreaterThan(0);
    expect(out.baseline).toEqual(
      expect.objectContaining({ source: 'tag', tag: '0.1.0', version: '0.1.0', retained: false }),
    );
    // the snapshot lived under the project's .thonnas/tmp and is gone after success
    expect(out.baseline.path.replace(/\\/g, '/')).toContain('/.thonnas/tmp/prev-baseline/');
    expect(await fs.pathExists(path.join(repo, '.thonnas', 'tmp', 'prev-baseline'))).toBe(false);
    expect(await fs.pathExists(path.join(path.dirname(repo), `${path.basename(repo)}-prev`))).toBe(false);
    // fixture git commands also write to stderr, so look only for the retained-baseline message
    expect(stderr.mock.calls.map((c) => String(c[0])).join('')).not.toContain('Previous-release baseline kept');
  });

  it('reads the subfolder component version history, not the repo root', async () => {
    // a root-level tag for another package must not become this component's baseline
    await writeVersion('0.1.0', 'export const a = 1;\n');
    commit('v1', '0.1.0');
    await fs.writeJson(path.join(repo, 'package.json'), { name: 'root', version: '9.0.0' });
    commit('root', '9.0.0');
    await writeVersion('0.2.0', 'export const a = 2;\n');
    commit('v2');

    await new ComponentBuildCommand(baseOpts, componentDir, buildOpts).execute();

    expectSuccess();
    expect(lastJson().fromVersion).toBe('0.1.0');
  });

  it('resolves the <pkg>@X tag form', async () => {
    await writeVersion('0.1.0', 'export const a = 1;\n');
    commit('v1', '@acme/api-x@0.1.0');
    await writeVersion('0.2.0', 'export const a = 2;\n');
    commit('v2');

    await new ComponentBuildCommand(baseOpts, componentDir, buildOpts).execute();

    expectSuccess();
    expect(lastJson().baseline).toEqual(expect.objectContaining({ tag: '@acme/api-x@0.1.0', version: '0.1.0' }));
  });

  it('builds the create-all set only with --no-update-set and creates no snapshot', async () => {
    await writeVersion('0.1.0', 'export const a = 1;\n');
    commit('v1', '0.1.0');
    await writeVersion('0.2.0', 'export const a = 2;\n');
    commit('v2');

    await new ComponentBuildCommand(baseOpts, componentDir, { ...buildOpts, noUpdateSet: true }).execute();

    expectSuccess();
    const out = lastJson();
    expect(out.baseline).toEqual({ source: 'none' });
    expect(out.updatePatchCount).toBe(0);
    expect(await fs.pathExists(path.join(repo, '.thonnas', 'tmp', 'prev-baseline'))).toBe(false);
  });

  it('builds against an explicit --prev-ref version', async () => {
    await writeVersion('0.1.0', 'export const a = 1;\n');
    commit('v1', '0.1.0');
    await writeVersion('0.2.0', 'export const a = 2;\n');
    commit('v2', '0.2.0');
    await writeVersion('0.3.0', 'export const a = 3;\n');
    commit('v3');

    await new ComponentBuildCommand(baseOpts, componentDir, { ...buildOpts, prevRef: '0.1.0' }).execute();

    expectSuccess();
    expect(lastJson().fromVersion).toBe('0.1.0');
  });

  it('exits 3 when there is no earlier tag (first release) and leaves nothing behind', async () => {
    await writeVersion('0.1.0', 'export const a = 1;\n');
    commit('v1');

    await new ComponentBuildCommand(baseOpts, componentDir, buildOpts).execute();

    expect(process.exitCode).toBe(3);
    expect(mockedOutput.error).toHaveBeenCalledWith(expect.stringContaining('--no-update-set'));
    expect(await fs.pathExists(path.join(repo, '.thonnas', 'tmp', 'prev-baseline'))).toBe(false);
  });

  it('never packages the snapshot even when the temp root sits inside the component', async () => {
    // a component folder that carries its own .thonnas: the temp root then lies inside the build root
    await fs.mkdirp(path.join(componentDir, '.thonnas'));
    await fs.mkdirp(path.join(repo, 'components', 'other'));
    await fs.remove(path.join(repo, '.thonnas'));
    await writeVersion('0.1.0', 'export const a = 1;\n');
    await fs.writeFile(path.join(componentDir, '.gitignore'), '.thonnas/\ndist/\n');
    commit('v1', '0.1.0');
    await writeVersion('0.2.0', 'export const a = 2;\n');
    commit('v2');

    await new ComponentBuildCommand(baseOpts, componentDir, buildOpts).execute();

    expectSuccess();
    const out = lastJson();
    const patchesDir = path.join(out.packageDir, 'patches');
    const listing = (await fs.pathExists(patchesDir))
      ? (await fs.readdir(patchesDir, { recursive: true } as any)).map(String).join('\n')
      : '';
    expect(listing).not.toContain('prev-baseline');
    expect(listing).not.toContain('baseline.marker');
  });
});

