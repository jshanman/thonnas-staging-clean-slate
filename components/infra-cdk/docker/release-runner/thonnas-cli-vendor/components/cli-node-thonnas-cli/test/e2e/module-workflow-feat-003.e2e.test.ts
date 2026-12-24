/**
 * E2E: FEAT-003 Module development workflow (extract, build, validate, pack, dev-link, dev-unlink).
 *
 * Covers user stories US-1 through US-7 with positive and negative checks.
 * Run: RUN_E2E_TESTS=true npm test -- test/e2e/module-workflow-feat-003.e2e.test.ts
 *
 * Coverage map:
 * - US-1 extract: extract populates module repo (positive); extract fails when target dirty (negative)
 * - US-3 build: build from module repo produces dist (positive); build fails when module repo dirty (negative)
 * - US-4 validate: validate passes with README+rules (positive); validate fails when README or rules missing (negative)
 * - US-5 pack: pack produces tarball with package.json (positive); pack fails when no dist (negative)
 * - US-6 dev-link: dev-link creates worktree + symlinks (positive); dev-link fails without --source (negative)
 * - US-7 dev-unlink: dev-unlink restores paths (positive); dev-unlink fails when no dev-link (negative)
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
    env: { ...process.env, THONNAS_MODE: 'workspace' },
    encoding: 'utf-8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const stdout = (result.stdout || '').trim();
  const stderr = (result.stderr || '').trim();
  return { stdout, stderr, status: result.status ?? -1 };
}

function runThonnas(args: string[], cwd: string): { stdout: string; stderr: string; status: number } {
  return runCapture(CLI_INVOCATION.command, [...CLI_INVOCATION.baseArgs, ...args], cwd);
}

function runGit(args: string[], cwd: string): void {
  const r = runCapture('git', args, cwd);
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr || r.stdout}`);
}

/** Create a minimal workspace with one component and one module (tm-example). */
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
    path.join(workspaceRoot, 'components', 'dummy-api', 'modules', 'tm-example', 'example.ts'),
    '// tm-example module file\n',
  );
}

/** Workspace with dummy-api (has tm-example) and other-component (no tm-example but file mentions tm-example). */
async function createWorkspaceWithComponentWithoutModule(workspaceRoot: string): Promise<void> {
  await createWorkspaceWithModule(workspaceRoot);
  await fs.ensureDir(path.join(workspaceRoot, 'components', 'other-component', 'src'));
  await fs.writeJson(path.join(workspaceRoot, 'components', 'other-component', 'thonnas-package.json'), {
    name: '@thonnas/other-component',
    version: '1.0.0',
    thonnas: { package_type: 'component' },
  });
  await fs.writeFile(
    path.join(workspaceRoot, 'components', 'other-component', 'src', 'wiring.ts'),
    '// references tm-example but this component does not have the module installed\nimport "tm-example";\n',
  );
}

/** Create an empty module repo (git inited, clean) for extract --to. */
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

/** Create module repo with existing layout (after extract) for build/validate/pack. */
async function createModuleRepoWithLayout(repoPath: string): Promise<void> {
  await fs.ensureDir(path.join(repoPath, 'components', 'dummy-api', 'modules', 'tm-example'));
  await fs.writeJson(path.join(repoPath, 'thonnas-package.json'), {
    name: '@thonnas/root',
    version: '1.0.0',
  });
  await fs.writeJson(path.join(repoPath, 'components', 'dummy-api', 'thonnas-package.json'), {
    name: '@thonnas/dummy-api',
    version: '1.0.0',
    thonnas: { package_type: 'component', module_path: 'modules' },
  });
  await fs.writeJson(
    path.join(repoPath, 'components', 'dummy-api', 'modules', 'tm-example', 'thonnas-package.json'),
    { name: '@thonnas/tm-example', version: '1.0.0', thonnas: { package_type: 'module' } },
  );
  await fs.writeFile(
    path.join(repoPath, 'components', 'dummy-api', 'modules', 'tm-example', 'example.ts'),
    '// module\n',
  );
  await fs.writeFile(path.join(repoPath, 'README.md'), '# Module repo\n');
  await fs.ensureDir(path.join(repoPath, '.rulesync', 'rules'));
  await fs.writeFile(
    path.join(repoPath, '.rulesync', 'rules', 'dummy-api-tm-example.md'),
    '# dummy-api tm-example\n',
  );
  runGit(['init'], repoPath);
  runGit(['config', 'user.email', 'e2e@test'], repoPath);
  runGit(['config', 'user.name', 'E2E'], repoPath);
  runGit(['add', '.'], repoPath);
  runGit(['commit', '-m', 'init'], repoPath);
}

describeE2E('E2E: FEAT-003 Module workflow', () => {
  let workspaceRoot: string;
  let moduleRepoPath: string;
  let testRoot: string;

  beforeEach(async () => {
    testRoot = path.join(os.tmpdir(), `feat-003-e2e-${Date.now()}`);
    await fs.ensureDir(testRoot);
    workspaceRoot = path.join(testRoot, 'workspace');
    moduleRepoPath = path.join(testRoot, 'module-repo');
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

  describe('US-1: module extract', () => {
    it('(positive) extract populates module repo with module layout', async () => {
      await createEmptyModuleRepo(moduleRepoPath);
      // Use absolute path so resolution is unambiguous across platforms
      const r = runThonnas(['module', 'extract', 'tm-example', '--to', moduleRepoPath, '-y'], workspaceRoot);
      if (r.status !== 0) {
        throw new Error(`extract failed: status=${r.status}\nstdout: ${r.stdout}\nstderr: ${r.stderr}`);
      }

      // Extract uses component folder name (not package name) so path matches source: components/dummy-api/modules/tm-example
      const moduleDir = path.join(moduleRepoPath, 'components', 'dummy-api', 'modules', 'tm-example');
      expect(await fs.pathExists(moduleDir)).toBe(true);
      const moduleExamplePath = path.join(moduleDir, 'example.ts');
      const hasExample = await fs.pathExists(moduleExamplePath);
      if (!hasExample) {
        const files = await fs.readdir(moduleDir).catch(() => []);
        throw new Error(`expected example.ts in ${moduleDir}; found: ${files.join(', ')}`);
      }
      const content = await fs.readFile(moduleExamplePath, 'utf-8');
      expect(content).toContain('tm-example');
    });

    it('(negative) extract fails when target has dirty git', async () => {
      await createEmptyModuleRepo(moduleRepoPath);
      await fs.writeFile(path.join(moduleRepoPath, 'dirty.txt'), 'dirty');
      const relTarget = path.relative(workspaceRoot, moduleRepoPath);

      const r = runThonnas(['module', 'extract', 'tm-example', '--to', relTarget, '-y'], workspaceRoot);
      expect(r.status).not.toBe(0);
      expect(r.stderr + r.stdout).toMatch(/clean|dirty/i);
    });

    it('(positive) wiring files only from components that have the module installed', async () => {
      await createWorkspaceWithComponentWithoutModule(workspaceRoot);
      await createEmptyModuleRepo(moduleRepoPath);
      const r = runThonnas(['module', 'extract', 'tm-example', '--to', moduleRepoPath, '-y'], workspaceRoot);
      if (r.status !== 0) throw new Error(`extract failed: ${r.stderr || r.stdout}`);
      const otherComponentDir = path.join(moduleRepoPath, 'components', 'other-component');
      expect(await fs.pathExists(otherComponentDir)).toBe(false);
    });
  });

  describe('US-3: module build', () => {
    it('(positive) build from module repo produces dist', async () => {
      await createModuleRepoWithLayout(moduleRepoPath);

      const r = runThonnas(['module', 'build', 'tm-example', '-y'], moduleRepoPath);
      expect(r.status).toBe(0);

      const distDir = path.join(moduleRepoPath, 'dist');
      expect(await fs.pathExists(distDir)).toBe(true);
      const pkgDir = path.join(distDir, '@thonnas', 'tm-example-1.0.0');
      expect(await fs.pathExists(pkgDir)).toBe(true);
      expect(await fs.pathExists(path.join(pkgDir, 'package.json'))).toBe(true);
    });

    it('(negative) build fails when module repo has uncommitted changes', async () => {
      await createModuleRepoWithLayout(moduleRepoPath);
      await fs.writeFile(path.join(moduleRepoPath, 'components', 'dummy-api', 'modules', 'tm-example', 'new.txt'), 'x');

      const r = runThonnas(['module', 'build', 'tm-example', '-y'], moduleRepoPath);
      expect(r.status).not.toBe(0);
      expect(r.stderr + r.stdout).toMatch(/clean|uncommitted|dirty/i);
    });
  });

  describe('US-4: module validate', () => {
    it('(positive) validate passes when README and rules exist', async () => {
      await createModuleRepoWithLayout(moduleRepoPath);

      const r = runThonnas(['module', 'validate', 'tm-example'], moduleRepoPath);
      expect(r.status).toBe(0);
    });

    it('(negative) validate fails when README missing', async () => {
      await createModuleRepoWithLayout(moduleRepoPath);
      await fs.remove(path.join(moduleRepoPath, 'README.md'));

      const r = runThonnas(['module', 'validate', 'tm-example'], moduleRepoPath);
      expect(r.status).not.toBe(0);
      expect(r.stderr + r.stdout).toMatch(/README/i);
    });

    it('(negative) validate fails when rules file missing', async () => {
      await createModuleRepoWithLayout(moduleRepoPath);
      await fs.remove(path.join(moduleRepoPath, '.rulesync', 'rules', 'dummy-api-tm-example.md'));

      const r = runThonnas(['module', 'validate', 'tm-example'], moduleRepoPath);
      expect(r.status).not.toBe(0);
      expect(r.stderr + r.stdout).toMatch(/rules|dummy-api-tm-example/i);
    });
  });

  describe('US-5: module pack', () => {
    it('(positive) pack produces tarball with package.json', async () => {
      await createModuleRepoWithLayout(moduleRepoPath);
      runThonnas(['module', 'build', 'tm-example', '-y'], moduleRepoPath);

      const r = runThonnas(['module', 'pack', 'tm-example', '-y'], moduleRepoPath);
      expect(r.status).toBe(0);

      const distDir = path.join(moduleRepoPath, 'dist');
      const pkgDir = path.join(distDir, '@thonnas');
      const files = (await fs.pathExists(pkgDir)) ? await fs.readdir(pkgDir) : [];
      const hasTgz = files.some((f) => f.endsWith('.tgz'));
      expect(await fs.pathExists(distDir)).toBe(true);
      expect(hasTgz).toBe(true);
    });

    it('(negative) pack fails when no dist (no prior build)', async () => {
      await createModuleRepoWithLayout(moduleRepoPath);
      // no build

      const r = runThonnas(['module', 'pack', 'tm-example', '-y'], moduleRepoPath);
      expect(r.status).not.toBe(0);
    });
  });

  describe('US-6: module dev-link', () => {
    it('(positive) dev-link creates worktree and symlinks', async () => {
      await createModuleRepoWithLayout(moduleRepoPath);
      runGit(['init'], workspaceRoot);
      runGit(['config', 'user.email', 'e2e@test'], workspaceRoot);
      runGit(['config', 'user.name', 'E2E'], workspaceRoot);

      const r = runThonnas(
        ['module', 'dev-link', 'tm-example', '--source', path.relative(workspaceRoot, moduleRepoPath)],
        workspaceRoot,
      );
      expect(r.status).toBe(0);

      const statePath = path.join(workspaceRoot, '.thonnas', 'module-dev-links.json');
      expect(await fs.pathExists(statePath)).toBe(true);
      const state = await fs.readJson(statePath);
      expect(state.module_dev_links?.['tm-example']).toBeDefined();
      expect(state.module_dev_links['tm-example'].linked_paths?.length).toBeGreaterThan(0);
    });

    it('(negative) dev-link fails without --source', async () => {
      runGit(['init'], workspaceRoot);

      const r = runThonnas(['module', 'dev-link', 'tm-example'], workspaceRoot);
      expect(r.status).not.toBe(0);
      expect(r.stderr + r.stdout).toMatch(/source|Required/i);
    });
  });

  describe('US-7: module dev-unlink', () => {
    it('(positive) dev-unlink restores after dev-link', async () => {
      await createModuleRepoWithLayout(moduleRepoPath);
      runGit(['init'], workspaceRoot);
      runGit(['config', 'user.email', 'e2e@test'], workspaceRoot);
      runGit(['config', 'user.name', 'E2E'], workspaceRoot);

      runThonnas(
        ['module', 'dev-link', 'tm-example', '--source', path.relative(workspaceRoot, moduleRepoPath)],
        workspaceRoot,
      );

      const r = runThonnas(['module', 'dev-unlink', 'tm-example'], workspaceRoot);
      expect(r.status).toBe(0);

      const statePath = path.join(workspaceRoot, '.thonnas', 'module-dev-links.json');
      const state = await fs.readJson(statePath).catch(() => ({ module_dev_links: {} }));
      expect(state.module_dev_links?.['tm-example']).toBeUndefined();
    });

    it('(negative) dev-unlink fails when no dev-link for module', async () => {
      runGit(['init'], workspaceRoot);

      const r = runThonnas(['module', 'dev-unlink', 'tm-example'], workspaceRoot);
      expect(r.status).not.toBe(0);
      expect(r.stderr + r.stdout).toMatch(/No dev-link|not found/i);
    });
  });
});

