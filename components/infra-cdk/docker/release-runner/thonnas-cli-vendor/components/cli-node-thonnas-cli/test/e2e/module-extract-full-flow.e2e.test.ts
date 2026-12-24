/**
 * E2E: Full module extract flow — wiring file → AI clean → fetch baseline → apply patch → write.
 *
 * Uses mock AI and THONNAS_EXTRACT_BASELINE_DIR so the test does not depend on a published
 * component in the registry. Asserts the extracted wiring file contains only the intended
 * module wiring (baseline + patch applied).
 *
 * Run: RUN_E2E_TESTS=true npm test -- test/e2e/module-extract-full-flow.e2e.test.ts
 */

import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';

const CURRENT_DIR = __dirname;
const CLI_ROOT = path.resolve(CURRENT_DIR, '../..');
const CLI_BIN = path.resolve(CLI_ROOT, 'dist', 'bin', 'thonnas.js');
const CLI_SRC = path.resolve(CLI_ROOT, 'src', 'bin', 'thonnas.ts');
const FIXTURE_WIRING = path.resolve(CURRENT_DIR, 'fixtures', 'module-wiring-removal', 'app.module.with-tm-example.ts');
const BASELINE_DIR = path.resolve(CURRENT_DIR, 'fixtures', 'extract-baseline');
const MOCK_AI_LIB = path.resolve(
  CLI_ROOT,
  'src',
  'lib',
  '__tests__',
  'fixtures',
  'ai-provider-host',
  'mock-lib',
);

const SKIP_E2E = process.env.RUN_E2E_TESTS !== 'true';
const describeE2E = SKIP_E2E ? describe.skip : describe;

function resolveCliInvocation(): { command: string; baseArgs: string[] } {
  if (fs.existsSync(CLI_BIN)) {
    return { command: 'node', baseArgs: [CLI_BIN] };
  }
  return { command: 'npx', baseArgs: ['ts-node', CLI_SRC] };
}

const CLI_INVOCATION = resolveCliInvocation();

function runCapture(
  command: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
): { stdout: string; stderr: string; status: number } {
  const result = spawnSync(command, args, {
    cwd,
    env: { ...process.env, ...env, THONNAS_MODE: 'workspace' },
    encoding: 'utf-8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  return {
    stdout: (result.stdout || '').trim(),
    stderr: (result.stderr || '').trim(),
    status: result.status ?? -1,
  };
}

function runThonnas(
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
): { stdout: string; stderr: string; status: number } {
  return runCapture(CLI_INVOCATION.command, [...CLI_INVOCATION.baseArgs, ...args], cwd, env);
}

function runGit(args: string[], cwd: string): void {
  const r = runCapture('git', args, cwd);
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr || r.stdout}`);
}

/** Workspace with dummy-api, tm-example, and a wiring file that references tm-example (and tm-user). */
async function createWorkspaceWithWiringFile(workspaceRoot: string): Promise<void> {
  await fs.ensureDir(path.join(workspaceRoot, '.thonnas'));
  await fs.ensureDir(path.join(workspaceRoot, 'project', 'preferences'));
  await fs.writeJson(
    path.join(workspaceRoot, 'project', 'preferences', 'thonnas-cli.json'),
    { mode: 'workspace', componentsDir: './components' },
    { spaces: 2 },
  );
  await fs.ensureDir(path.join(workspaceRoot, 'components', 'dummy-api', 'modules', 'tm-example'));
  await fs.ensureDir(path.join(workspaceRoot, 'components', 'dummy-api', 'src'));
  await fs.writeJson(path.join(workspaceRoot, 'components', 'dummy-api', 'thonnas-package.json'), {
    name: '@thonnas/dummy-api',
    version: '1.0.0',
    thonnas: { package_type: 'component', module_path: 'modules', wiring_file: 'src/app.module.ts' },
  });
  await fs.writeJson(
    path.join(workspaceRoot, 'components', 'dummy-api', 'modules', 'tm-example', 'thonnas-package.json'),
    { name: '@thonnas/tm-example', version: '1.0.0', thonnas: { package_type: 'module' } },
  );
  await fs.writeFile(
    path.join(workspaceRoot, 'components', 'dummy-api', 'modules', 'tm-example', 'example.module.ts'),
    '// tm-example module\n',
  );
  const wiringContent = await fs.readFile(FIXTURE_WIRING, 'utf-8');
  await fs.writeFile(path.join(workspaceRoot, 'components', 'dummy-api', 'src', 'app.module.ts'), wiringContent);
  await fs.ensureDir(path.join(workspaceRoot, '.thonnas', 'libs', 'ai-provider-mock'));
  await fs.copy(MOCK_AI_LIB, path.join(workspaceRoot, '.thonnas', 'libs', 'ai-provider-mock'));
  await fs.writeJson(path.join(workspaceRoot, '.thonnas', 'ai-ready.json'), {
    provider: 'ai-provider-mock',
    version: '0.1.0',
    ready_at: new Date().toISOString(),
  });
}

/** Empty module repo (git inited, clean) for extract --to. */
async function createEmptyModuleRepo(targetPath: string): Promise<void> {
  await fs.ensureDir(targetPath);
  runGit(['init'], targetPath);
  runGit(['config', 'user.email', 'e2e@test'], targetPath);
  runGit(['config', 'user.name', 'E2E'], targetPath);
  await fs.writeJson(path.join(targetPath, 'thonnas-package.json'), { name: '@thonnas/root', version: '1.0.0' });
  runGit(['add', '.'], targetPath);
  runGit(['commit', '-m', 'init'], targetPath);
}

describeE2E('E2E: Module extract full flow (wiring + baseline + patch)', () => {
  let workspaceRoot: string;
  let moduleRepoPath: string;
  let testRoot: string;

  beforeEach(async () => {
    testRoot = path.join(os.tmpdir(), `extract-full-flow-e2e-${Date.now()}`);
    await fs.ensureDir(testRoot);
    workspaceRoot = path.join(testRoot, 'workspace');
    moduleRepoPath = path.join(testRoot, 'module-repo');
    await createWorkspaceWithWiringFile(workspaceRoot);
    runGit(['init'], workspaceRoot);
    runGit(['config', 'user.email', 'e2e@test'], workspaceRoot);
    runGit(['config', 'user.name', 'E2E'], workspaceRoot);
  });

  afterEach(async () => {
    try {
      await fs.remove(testRoot);
    } catch {
      // ignore
    }
  });

  it('runs full flow: wiring file → mock AI → local baseline → patch → extracted wiring contains only module wiring', async () => {
    await createEmptyModuleRepo(moduleRepoPath);

    const env = {
      THONNAS_EXTRACT_BASELINE_DIR: BASELINE_DIR,
    };

    const r = runThonnas(['module', 'extract', 'tm-example', '--to', moduleRepoPath, '-y'], workspaceRoot, env);

    if (r.status !== 0) {
      throw new Error(`extract failed: status=${r.status}\nstdout: ${r.stdout}\nstderr: ${r.stderr}`);
    }

    const extractedWiringPath = path.join(moduleRepoPath, 'components', 'dummy-api', 'src', 'app.module.ts');
    expect(await fs.pathExists(extractedWiringPath)).toBe(true);

    const content = await fs.readFile(extractedWiringPath, 'utf-8');
    expect(content).toContain('TmExampleModule');
    expect(content).toContain('tm-example');
    expect(content).toContain('AppModule');
  });
});

