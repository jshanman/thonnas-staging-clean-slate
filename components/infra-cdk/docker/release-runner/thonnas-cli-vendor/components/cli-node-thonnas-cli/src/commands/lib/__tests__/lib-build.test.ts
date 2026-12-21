/**
 * LibBuildCommand with a real git repository (FEAT-014 phase 3, AC-6.1 to AC-6.5).
 * Only the output channels and the mode guard are mocked; git, the baseline snapshot and the lib
 * generator are real.
 */

import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';

jest.mock('../../../lib/logger');
jest.mock('../../../lib/output-formatter');

import { OutputFormatter } from '../../../lib/output-formatter';
import { LibBuildCommand } from '../build';

const mockedOutput = OutputFormatter as jest.Mocked<typeof OutputFormatter>;

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

async function writeLib(libDir: string, version: string, body: string): Promise<void> {
  await fs.outputJson(path.join(libDir, 'thonnas-package.json'), {
    name: '@acme/sdk-x',
    version,
    thonnas: { package_type: 'lib', key: 'sdk-x', lib_type: 'sdk' },
  });
  await fs.outputFile(path.join(libDir, 'README.md'), body);
  await fs.outputFile(path.join(libDir, 'docs', 'package-overview.md'), 'Overview.\n');
  await fs.outputFile(path.join(libDir, 'docs', `changelog.${version}.md`), `## ${version}\n`);
}

describe('LibBuildCommand baseline (real git)', () => {
  let root: string;
  let stderr: jest.SpyInstance;
  const opts = { json: true, yes: true } as const;

  beforeEach(async () => {
    jest.clearAllMocks();
    process.exitCode = undefined as unknown as number;
    stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'lib-build-'));
  });

  afterEach(async () => {
    stderr.mockRestore();
    await fs.remove(root);
    process.exitCode = undefined as unknown as number;
  });

  function initRepo(): void {
    git(root, 'init', '-q');
    git(root, 'config', 'user.email', 't@t.com');
    git(root, 'config', 'user.name', 't');
    git(root, 'config', 'commit.gpgsign', 'false');
    git(root, 'config', 'core.autocrlf', 'false');
  }

  function commit(message: string, tag?: string): void {
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', message);
    if (tag) git(root, 'tag', tag);
  }

  function lastJson(): any {
    const calls = mockedOutput.success.mock.calls;
    return calls[calls.length - 1][1];
  }

  function errors(): string {
    return mockedOutput.error.mock.calls.map((c) => String(c[0])).join(' | ');
  }

  function expectSuccess(): void {
    expect({ exitCode: process.exitCode, errors: errors() }).toEqual({ exitCode: 0, errors: '' });
  }

  it('never builds an update set: a lib package is the latest code only, even with a previous tag or --prev-* flags', async () => {
    initRepo();
    const libDir = path.join(root, 'libs', 'sdk-x');
    await fs.outputFile(path.join(root, '.gitignore'), '.thonnas/\ndist/\n');
    await writeLib(libDir, '1.0.0', 'one\n');
    commit('v1', '1.0.0');
    await writeLib(libDir, '1.1.0', 'two\n');
    commit('v2');

    await new LibBuildCommand(opts, libDir, { prevRef: '1.0.0' }).execute();

    expectSuccess();
    const out = lastJson();
    expect(out.update).toBeUndefined();
    expect(out.baseline).toEqual({ source: 'none' });
    expect(await fs.pathExists(path.join(out.packageDir ?? libDir, 'thonnas-update.json'))).toBe(false);
    expect(await fs.pathExists(path.join(root, '.thonnas', 'tmp', 'prev-baseline'))).toBe(false);
  });

  it('builds the full copy only with --no-update-set, in or out of git', async () => {
    await writeLib(root, '1.0.0', 'one\n');

    await new LibBuildCommand(opts, root, { noUpdateSet: true }).execute();

    expectSuccess();
    expect(lastJson().baseline).toEqual({ source: 'none' });
    expect(lastJson().update).toBeUndefined();
  });

  it('creates no snapshot when the lib fails validation (missing package docs)', async () => {
    initRepo();
    await fs.outputFile(path.join(root, '.gitignore'), '.thonnas/\ndist/\n');
    await writeLib(root, '1.0.0', 'one\n');
    commit('v1', '1.0.0');
    await writeLib(root, '1.1.0', 'two\n');
    await fs.remove(path.join(root, 'docs', 'changelog.1.1.0.md'));
    commit('v2');

    await new LibBuildCommand(opts, root).execute();

    expect(process.exitCode).toBe(1);
    expect(errors()).toContain('Lib build failed');
    expect(await fs.pathExists(path.join(root, '.thonnas', 'tmp', 'prev-baseline'))).toBe(false);
    expect(stderr.mock.calls.map((c) => String(c[0])).join('')).not.toContain('Previous-release baseline kept');
  });

  it('reports an invalid lib validation error before any baseline error, even outside git (F-001)', async () => {
    await writeLib(root, '1.0.0', 'one');
    await fs.remove(path.join(root, 'docs', 'package-overview.md'));

    await new LibBuildCommand(opts, root).execute();

    expect(process.exitCode).toBe(1);
    expect(errors()).toContain('Lib build failed');
    expect(errors()).toContain('package doc');
    expect(errors()).not.toContain('not inside a git repository');
  });

  it('reports a non-lib package as a validation error, not as a baseline error', async () => {
    await fs.outputJson(path.join(root, 'thonnas-package.json'), {
      name: '@acme/not-a-lib', version: '1.0.0', thonnas: { package_type: 'component' },
    });

    await new LibBuildCommand(opts, root).execute();

    expect(process.exitCode).toBe(1);
    expect(errors()).toContain('not a lib package');
  });

  it.each([
    [{ prevRef: 'r', prevVersion: 'p' }, '--prev-ref', '--prev-version'],
    [{ prevRef: 'r', noUpdateSet: true }, '--prev-ref', '--no-update-set'],
    [{ prevVersion: 'p', noUpdateSet: true }, '--prev-version', '--no-update-set'],
    [{ prevRef: '', noUpdateSet: true }, '--prev-ref', '--no-update-set'],
  ])('rejects %j before any work with exit 1 naming both flags', async (flags, a, b) => {
    await writeLib(root, '1.0.0', 'one\n');

    await new LibBuildCommand(opts, root, flags).execute();

    expect(process.exitCode).toBe(1);
    expect(errors()).toContain(a);
    expect(errors()).toContain(b);
    expect(await fs.pathExists(path.join(root, 'dist'))).toBe(false);
  });

  it('lets an unreadable thonnas-package.json keep the generator error instead of exit 3', async () => {
    await new LibBuildCommand(opts, root).execute();

    expect(process.exitCode).toBe(1);
    expect(errors()).toContain('Lib build failed');
  });
});

