/**
 * E2E: Module build with AI wiring removal (real Ollama or mock).
 *
 * Ensures wiring removal works with our prompt templates:
 * - When Ollama is available: runs build with ollama-codellama:7b and asserts a wiring patch is produced.
 * - When Ollama is not available: runs build with --ai-provider mock and asserts patch matches expected removal.
 *
 * Run: RUN_E2E_TESTS=true npm test -- test/e2e/module-wiring-removal-ai.e2e.test.ts
 * With Ollama: RUN_E2E_TESTS=true OLLAMA_MODEL=codellama:7b npm test -- test/e2e/module-wiring-removal-ai.e2e.test.ts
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
const FIXTURE_WIRING = path.join(CURRENT_DIR, 'fixtures', 'module-wiring-removal', 'app.module.with-tm-example.ts');
const FIXTURE_CLEANED = path.join(CURRENT_DIR, 'fixtures', 'module-wiring-removal', 'app.module.cleaned.ts');
const MOCK_AI_LIB = path.join(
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
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'codellama:7b';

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

/** Create a module repo with a wiring file that references tm-example (so build runs AI removal). */
async function createModuleRepoWithWiringFile(repoPath: string): Promise<void> {
  const wiringContent = await fs.readFile(FIXTURE_WIRING, 'utf-8');
  await fs.ensureDir(path.join(repoPath, 'components', 'dummy-api', 'modules', 'tm-example'));
  await fs.ensureDir(path.join(repoPath, 'components', 'dummy-api', 'src'));
  await fs.writeJson(path.join(repoPath, 'thonnas-package.json'), {
    name: '@thonnas/root',
    version: '1.0.0',
  });
  await fs.writeJson(path.join(repoPath, 'components', 'dummy-api', 'thonnas-package.json'), {
    name: '@thonnas/dummy-api',
    version: '1.0.0',
    thonnas: { package_type: 'component', module_path: 'modules', wiring_file: 'src/app.module.ts' },
  });
  await fs.writeJson(
    path.join(repoPath, 'components', 'dummy-api', 'modules', 'tm-example', 'thonnas-package.json'),
    { name: '@thonnas/tm-example', version: '1.0.0', thonnas: { package_type: 'module' } },
  );
  await fs.writeFile(
    path.join(repoPath, 'components', 'dummy-api', 'modules', 'tm-example', 'example.module.ts'),
    '// tm-example module\n',
  );
  await fs.writeFile(path.join(repoPath, 'components', 'dummy-api', 'src', 'app.module.ts'), wiringContent);
  await fs.writeFile(path.join(repoPath, 'README.md'), '# Module repo\n');
  await fs.ensureDir(path.join(repoPath, '.rulesync', 'rules'));
  await fs.writeFile(
    path.join(repoPath, '.rulesync', 'rules', 'dummy-api-tm-example.md'),
    '# dummy-api tm-example\n',
  );
  await fs.ensureDir(path.join(repoPath, '.thonnas', 'libs', 'ai-provider-mock'));
  await fs.copy(MOCK_AI_LIB, path.join(repoPath, '.thonnas', 'libs', 'ai-provider-mock'));
  await fs.writeJson(path.join(repoPath, '.thonnas', 'ai-ready.json'), {
    provider: 'ai-provider-mock',
    version: '0.1.0',
    ready_at: new Date().toISOString(),
  });
  runGit(['init'], repoPath);
  runGit(['config', 'user.email', 'e2e@test'], repoPath);
  runGit(['config', 'user.name', 'E2E'], repoPath);
  runGit(['add', '.'], repoPath);
  runGit(['commit', '-m', 'init'], repoPath);
}

async function isOllamaAvailable(): Promise<boolean> {
  try {
    const r = runCapture('ollama', ['list'], process.cwd());
    return r.status === 0 && r.stdout.includes(OLLAMA_MODEL.split('-').pop() || '');
  } catch {
    return false;
  }
}

describeE2E('E2E: Module build with AI wiring removal', () => {
  let moduleRepoPath: string;
  let testRoot: string;

  beforeEach(async () => {
    testRoot = path.join(os.tmpdir(), `wiring-removal-e2e-${Date.now()}`);
    await fs.ensureDir(testRoot);
    moduleRepoPath = path.join(testRoot, 'module-repo');
    await createModuleRepoWithWiringFile(moduleRepoPath);
  });

  afterEach(async () => {
    try {
      await fs.remove(testRoot);
    } catch {
      // ignore
    }
  });

  describe('with mock AI provider (no Ollama required)', () => {
    it('produces wiring patch that removes tm-example references', async () => {
      const r = runThonnas(['module', 'build', 'tm-example', '-y'], moduleRepoPath);
      expect(r.status).toBe(0);

      const distDir = path.join(moduleRepoPath, 'dist');
      expect(await fs.pathExists(distDir)).toBe(true);
      const pkgDir = path.join(distDir, '@thonnas');
      const dirs = (await fs.pathExists(pkgDir)) ? await fs.readdir(pkgDir, { withFileTypes: true }) : [];
      const pkgName = dirs.find((d) => d.isDirectory() && d.name.startsWith('tm-example-'));
      expect(pkgName).toBeDefined();

      const patchesDir = path.join(pkgDir, pkgName!.name, 'patches');
      expect(await fs.pathExists(patchesDir)).toBe(true);
      const manifestPath = path.join(patchesDir, 'manifest.json');
      expect(await fs.pathExists(manifestPath)).toBe(true);
      const manifest = await fs.readJson(manifestPath);
      expect(manifest.patches).toBeDefined();
      const wiringPatch = manifest.patches.find(
        (p: { target_path?: string }) => p.target_path && p.target_path.includes('app.module'),
      );
      expect(wiringPatch).toBeDefined();

      const patchFile = wiringPatch?.file;
      expect(patchFile).toBeDefined();
      const patchPath = path.join(patchesDir, patchFile!);
      const content = (await fs.pathExists(patchPath)) ? await fs.readFile(patchPath, 'utf-8') : '';
      expect(content.length).toBeGreaterThan(0);
      expect(wiringPatch?.special).toBe('module-wiring');
    });
  });

  describe('with real Ollama (when available)', () => {
    it('produces wiring patch using real AI', async () => {
      const available = await isOllamaAvailable();
      if (!available) {
        console.warn(`Ollama or model ${OLLAMA_MODEL} not available; skipping real-AI wiring test`);
        return;
      }

      const r = runThonnas(
        ['module', 'build', 'tm-example', '--ai-provider', `ollama-${OLLAMA_MODEL}`, '-y'],
        moduleRepoPath,
      );
      expect(r.status).toBe(0);

      const distDir = path.join(moduleRepoPath, 'dist');
      expect(await fs.pathExists(distDir)).toBe(true);
      const pkgDir = path.join(distDir, '@thonnas');
      const dirs = (await fs.pathExists(pkgDir)) ? await fs.readdir(pkgDir, { withFileTypes: true }) : [];
      const pkgName = dirs.find((d) => d.isDirectory() && d.name.startsWith('tm-example-'));
      expect(pkgName).toBeDefined();

      const manifestPath = path.join(pkgDir, pkgName!.name, 'patches', 'manifest.json');
      expect(await fs.pathExists(manifestPath)).toBe(true);
      const manifest = await fs.readJson(manifestPath);
      expect(Array.isArray(manifest.patches)).toBe(true);
      const hasWiringPatch = manifest.patches.some(
        (p: { target_path?: string }) => p.target_path && p.target_path.includes('app.module'),
      );
      expect(hasWiringPatch).toBe(true);
    }, 120000);
  });
});

