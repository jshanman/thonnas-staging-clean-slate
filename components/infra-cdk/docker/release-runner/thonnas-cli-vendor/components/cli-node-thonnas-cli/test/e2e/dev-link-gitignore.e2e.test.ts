/**
 * E2E: dev-link / dev-unlink with .gitignore — linked folder must not appear in git status.
 *
 * Runs in a temp workspace (gitignored from repo): git init, thonnas dev-link,
 * then git status from workspace root must not show the linked component path.
 */

import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';

const CURRENT_DIR = __dirname;
const REPO_ROOT = path.resolve(CURRENT_DIR, '../../../..');
const CLI_ROOT = path.join(REPO_ROOT, 'components', 'cli-node-thonnas-cli');
const CLI_BIN = path.join(CLI_ROOT, 'dist', 'bin', 'thonnas.js');
const CLI_SRC = path.join(CLI_ROOT, 'src', 'bin', 'thonnas.ts');

const SKIP_E2E = process.env.RUN_E2E_TESTS !== 'true';
const describeE2E = SKIP_E2E ? describe.skip : describe;

function resolveCliInvocation() {
  if (fs.existsSync(CLI_BIN)) {
    return { command: 'node', baseArgs: [CLI_BIN] };
  }
  return { command: 'npx', baseArgs: ['ts-node', CLI_SRC] };
}

const CLI_INVOCATION = resolveCliInvocation();

function runCapture(command: string, args: string[], cwd: string): string {
  const result = spawnSync(command, args, {
    cwd,
    env: process.env,
    encoding: 'utf-8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(' ')} failed: ${result.stderr || result.stdout}`,
    );
  }
  return (result.stdout || '') + (result.stderr || '');
}

function run(command: string, args: string[], cwd: string): void {
  const result = spawnSync(command, args, {
    cwd,
    env: process.env,
    stdio: 'inherit',
  });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed with exit code ${result.status}`);
  }
}

describeE2E('E2E: dev-link gitignore', () => {
  let workspace: string;
  let sourceRepo: string;

  beforeEach(async () => {
    workspace = path.join(os.tmpdir(), `thonnas-dev-link-e2e-${Date.now()}`);
    await fs.ensureDir(workspace);
    await fs.ensureDir(path.join(workspace, 'project', 'preferences'));
    await fs.writeJson(path.join(workspace, 'project', 'preferences', 'thonnas-cli.json'), {
      mode: 'workspace',
      componentsDir: './components',
    }, { spaces: 2 });
    await fs.ensureDir(path.join(workspace, 'components'));
    sourceRepo = path.join(workspace, 'external-source-repo');
    await fs.ensureDir(path.join(sourceRepo, 'components', 'linked-comp'));
    await fs.writeFile(
      path.join(sourceRepo, 'components', 'linked-comp', 'package.json'),
      '{"name":"linked-comp"}',
    );
    run('git', ['init'], sourceRepo);
    run('git', ['config', 'user.email', 'e2e@test'], sourceRepo);
    run('git', ['config', 'user.name', 'E2E'], sourceRepo);
    run('git', ['add', '.'], sourceRepo);
    run('git', ['commit', '-m', 'init'], sourceRepo);
  });

  afterEach(async () => {
    try {
      await fs.remove(workspace);
    } catch {
      // ignore
    }
  });

  it('dev-link adds path to .gitignore so linked folder does not appear in git status', async () => {
    run('git', ['init'], workspace);

    run(
      CLI_INVOCATION.command,
      [
        ...CLI_INVOCATION.baseArgs,
        'component',
        'dev-link',
        '--component',
        'linked-comp',
        '--source',
        sourceRepo,
      ],
      workspace,
    );

    const statusOut = runCapture('git', ['status', '--short'], workspace);
    expect(statusOut).not.toMatch(/linked-comp/);
    expect(statusOut).not.toMatch(/components\/linked-comp/);

    const gitignore = await fs.readFile(path.join(workspace, '.gitignore'), 'utf-8');
    expect(gitignore).toContain('components/linked-comp');
  });

  it('dev-unlink removes path from .gitignore section', async () => {
    run('git', ['init'], workspace);
    run(
      CLI_INVOCATION.command,
      [
        ...CLI_INVOCATION.baseArgs,
        'component',
        'dev-link',
        '--component',
        'linked-comp',
        '--source',
        sourceRepo,
      ],
      workspace,
    );

    run(
      CLI_INVOCATION.command,
      [...CLI_INVOCATION.baseArgs, 'component', 'dev-unlink', '--component', 'linked-comp'],
      workspace,
    );

    const gitignore = await fs.readFile(path.join(workspace, '.gitignore'), 'utf-8');
    expect(gitignore).not.toContain('components/linked-comp');
  });
});

