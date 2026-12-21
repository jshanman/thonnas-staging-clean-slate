/**
 * E2E: Full pipeline — extract → build → pack → install.
 *
 * 1. Create a workspace with a component and tm-example module.
 * 2. Extract to a module repo.
 * 3. Build (with mock AI so no Ollama required) and pack.
 * 4. Create a consumer workspace with thonnas-package.json referencing the module.
 * 5. Copy the tarball into consumer's local mock registry.
 * 6. Run thonnas module install @thonnas/tm-example@1.0.0 --use-local-packages.
 * 7. Assert the module is installed (files under component, patches applied if any).
 *
 * Run: RUN_E2E_TESTS=true npm test -- test/e2e/module-full-pipeline-install.e2e.test.ts
 */

import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as tar from 'tar';

const CURRENT_DIR = __dirname;
const REPO_ROOT = path.resolve(CURRENT_DIR, '../../../..');
const CLI_ROOT = path.join(REPO_ROOT, 'components', 'cli-node-thonnas-cli');
const CLI_BIN = path.join(CLI_ROOT, 'dist', 'bin', 'thonnas.js');
const CLI_SRC = path.join(CLI_ROOT, 'src', 'bin', 'thonnas.ts');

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
): { stdout: string; stderr: string; status: number } {
  const result = spawnSync(command, args, {
    cwd,
    env: { ...process.env },
    encoding: 'utf-8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  return {
    stdout: (result.stdout || '').trim(),
    stderr: (result.stderr || '').trim(),
    status: result.status ?? -1,
  };
}

function runThonnas(args: string[], cwd: string): { stdout: string; stderr: string; status: number } {
  return runCapture(CLI_INVOCATION.command, [...CLI_INVOCATION.baseArgs, ...args], cwd);
}

function runGit(args: string[], cwd: string): void {
  const r = runCapture('git', args, cwd);
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr || r.stdout}`);
}

async function createWorkspaceWithModule(workspaceRoot: string): Promise<void> {
  await fs.ensureDir(path.join(workspaceRoot, '.thonnas'));
  await fs.ensureDir(path.join(workspaceRoot, 'project', 'preferences'));
  await fs.writeJson(
    path.join(workspaceRoot, 'project', 'preferences', 'thonnas-cli.json'),
    { mode: 'workspace', componentsDir: './components' },
    { spaces: 2 },
  );
  await fs.ensureDir(path.join(workspaceRoot, 'components', 'dummy-api', 'modules', 'tm-example'));
  await fs.writeJson(path.join(workspaceRoot, 'components', 'dummy-api', 'thonnas-package.json'), {
    name: '@thonnas/dummy-api',
    version: '1.0.0',
    thonnas: { package_type: 'component', module_path: 'modules' },
  });
  await fs.writeJson(
    path.join(workspaceRoot, 'components', 'dummy-api', 'modules', 'tm-example', 'thonnas-package.json'),
    { name: '@thonnas/tm-example', version: '1.0.0', thonnas: { package_type: 'module' } },
  );
  await fs.writeFile(
    path.join(workspaceRoot, 'components', 'dummy-api', 'modules', 'tm-example', 'index.ts'),
    '// tm-example module\n',
  );
}

async function createEmptyModuleRepo(targetPath: string): Promise<void> {
  await fs.ensureDir(targetPath);
  runGit(['init'], targetPath);
  runGit(['config', 'user.email', 'e2e@test'], targetPath);
  runGit(['config', 'user.name', 'E2E'], targetPath);
  await fs.writeJson(path.join(targetPath, 'thonnas-package.json'), {
    name: '@thonnas/root',
    version: '1.0.0',
  });
  runGit(['add', '.'], targetPath);
  runGit(['commit', '-m', 'init'], targetPath);
}

function sha512File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha512');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (d) => hash.update(d));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

describeE2E('E2E: Module full pipeline (extract → build → pack → install)', () => {
  let testRoot: string;
  let workspaceRoot: string;
  let moduleRepoPath: string;
  let consumerRoot: string;

  beforeEach(async () => {
    testRoot = path.join(os.tmpdir(), `module-pipeline-e2e-${Date.now()}`);
    await fs.ensureDir(testRoot);
    workspaceRoot = path.join(testRoot, 'workspace');
    moduleRepoPath = path.join(testRoot, 'module-repo');
    consumerRoot = path.join(testRoot, 'consumer');
    await createWorkspaceWithModule(workspaceRoot);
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

  it('extract → build → pack → install from local mock registry', async () => {
    // --- Extract (target may not exist; extract creates it) ---
    const r1 = runThonnas(['module', 'extract', 'tm-example', '--to', moduleRepoPath, '-y'], workspaceRoot);
    if (r1.status !== 0) throw new Error(`extract failed: ${r1.stderr || r1.stdout}`);
    expect(r1.status).toBe(0);

    // Extract writes to components/<folder>/... (component folder name, not package name)
    const extractedModuleDir = path.join(moduleRepoPath, 'components', 'dummy-api', 'modules', 'tm-example');
    expect(await fs.pathExists(extractedModuleDir)).toBe(true);
    await fs.writeJson(path.join(moduleRepoPath, 'components', 'dummy-api', 'thonnas-package.json'), {
      name: '@thonnas/dummy-api',
      version: '1.0.0',
      thonnas: { package_type: 'component', module_path: 'modules' },
    });
    await fs.writeFile(path.join(moduleRepoPath, 'README.md'), '# Module repo\n');
    await fs.ensureDir(path.join(moduleRepoPath, '.rulesync', 'rules'));
    await fs.writeFile(
      path.join(moduleRepoPath, '.rulesync', 'rules', 'dummy-api-tm-example.md'),
      '# dummy-api tm-example\n',
    );
    runGit(['init'], moduleRepoPath);
    runGit(['config', 'user.email', 'e2e@test'], moduleRepoPath);
    runGit(['config', 'user.name', 'E2E'], moduleRepoPath);
    runGit(['add', '.'], moduleRepoPath);
    runGit(['commit', '-m', 'add readme and rules'], moduleRepoPath);

    // --- Build (mock AI so no Ollama); default version 0.0.1 from root/module package ---
    const r2 = runThonnas(['module', 'build', 'tm-example', '--ai-provider', 'mock', '-y'], moduleRepoPath);
    if (r2.status !== 0) throw new Error(`build failed: ${r2.stderr || r2.stdout}`);
    expect(r2.status).toBe(0);

    const distDir = path.join(moduleRepoPath, 'dist');
    if (!(await fs.pathExists(distDir))) {
      throw new Error(`build succeeded but dist missing. stdout: ${r2.stdout} stderr: ${r2.stderr}`);
    }
    const pkgDirs = await fs.readdir(path.join(distDir, '@thonnas'), { withFileTypes: true });
    const pkgDirName = pkgDirs.find((d) => d.isDirectory() && d.name.startsWith('tm-example-'))?.name;
    expect(pkgDirName).toBeDefined();

    // --- Pack (creates .tgz and .meta.json from dist package dir) ---
    const r3 = runThonnas(['module', 'pack', 'tm-example', '-y'], moduleRepoPath);
    expect(r3.status).toBe(0);
    const tarballPath = path.join(distDir, '@thonnas', `${pkgDirName!}.tgz`);
    const metaPath = path.join(distDir, '@thonnas', `${pkgDirName!}.meta.json`);
    expect(await fs.pathExists(tarballPath)).toBe(true);
    expect(await fs.pathExists(metaPath)).toBe(true);
    const tarList: string[] = [];
    await tar.list({ file: tarballPath, onentry: (e) => tarList.push(e.path) });
    expect(tarList.some((p) => p.replace(/\\/g, '/').includes('thonnas-package.json'))).toBe(true);

    // --- Consumer workspace ---
    await fs.ensureDir(path.join(consumerRoot, 'components', 'dummy-api'));
    await fs.ensureDir(path.join(consumerRoot, 'project', 'preferences'));
    await fs.writeJson(
      path.join(consumerRoot, 'project', 'preferences', 'thonnas-cli.json'),
      { mode: 'project', componentsDir: './components' },
      { spaces: 2 },
    );
    await fs.writeJson(path.join(consumerRoot, 'thonnas-package.json'), {
      name: 'consumer-project',
      version: '1.0.0',
      dependencies: { '@thonnas/tm-example': '0.0.1' },
      thonnas: { package_type: 'project' },
    }, { spaces: 2 });
    await fs.writeJson(path.join(consumerRoot, 'components', 'dummy-api', 'thonnas-package.json'), {
      name: '@thonnas/dummy-api',
      version: '1.0.0',
      thonnas: { package_type: 'component', module_path: 'modules' },
    });
    await fs.writeFile(path.join(consumerRoot, '.gitignore'), '.thonnas/\n');
    runGit(['init'], consumerRoot);
    runGit(['config', 'user.email', 'e2e@test'], consumerRoot);
    runGit(['config', 'user.name', 'E2E'], consumerRoot);
    runGit(['add', '.'], consumerRoot);
    runGit(['commit', '-m', 'init'], consumerRoot);

    // Copy tarball and meta to local mock registry (name: tm-example-1.0.0.tgz)
    const mockReg = path.join(consumerRoot, '.thonnas', 'packages', 'mocks', '@thonnas');
    await fs.ensureDir(mockReg);
    const consumerTarball = path.join(mockReg, 'tm-example-0.0.1.tgz');
    await fs.copy(tarballPath, consumerTarball);
    const tarListConsumer: string[] = [];
    await tar.list({ file: consumerTarball, onentry: (e) => tarListConsumer.push(e.path) });
    expect(tarListConsumer.some((p) => p.replace(/\\/g, '/').includes('thonnas-package.json'))).toBe(true);
    const meta = await fs.readJson(metaPath);
    const sha512 = await sha512File(consumerTarball);
    await fs.writeJson(path.join(mockReg, 'tm-example-0.0.1.meta.json'), {
      name: '@thonnas/tm-example',
      version: '0.0.1',
      checksums: { sha512 },
    }, { spaces: 2 });

    // --- Install from local packages ---
    const r4 = runThonnas(
      ['module', 'install', '@thonnas/tm-example@0.0.1', '--use-local-packages', '-y'],
      consumerRoot,
    );
    if (r4.status !== 0) {
      throw new Error(`install failed: ${r4.stderr}\n${r4.stdout}`);
    }
    expect(r4.status).toBe(0);

    // Assert module installed
    const installedModulePath = path.join(consumerRoot, 'components', 'dummy-api', 'modules', 'tm-example');
    expect(await fs.pathExists(installedModulePath)).toBe(true);
    const indexPath = path.join(installedModulePath, 'index.ts');
    expect(await fs.pathExists(indexPath)).toBe(true);
    const content = await fs.readFile(indexPath, 'utf-8');
    expect(content).toContain('tm-example');
  }, 90000);
});

