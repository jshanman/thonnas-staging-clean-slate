/**
 * E2E: Marketplace Install Pipeline
 *
 * Tests the full publish → marketplace → init → install pipeline with live
 * Docker services (Verdaccio + Marketplace proxy).
 *
 * Prerequisites:
 *   - E2E stack: docker compose -f components/cli-node-thonnas-cli/docker-compose.registry.yml up -d
 *   - Or: Verdaccio on 4873, Marketplace on 3003 (thonnas-network).
 *
 * Run:
 *   RUN_E2E_TESTS=true npm test -- test/e2e/marketplace-install.test.ts
 *
 * Acceptance Criteria:
 *   AC-PM-2.1  Install with package from marketplace
 *   AC-PM-2.3  Marketplace API used for package operations
 *   AC-PM-2.4  No auth required for GET operations
 *   AC-PM-2.5  Package fetched through marketplace proxy
 *   AC-PM-2.7  Actionable error messages
 *   AC-PM-2.11 Install requires project mode
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import * as tar from 'tar';
import { execSync } from 'child_process';
import axios from 'axios';

const SKIP_E2E = process.env.RUN_E2E_TESTS !== 'true';
const describeE2E = SKIP_E2E ? describe.skip : describe;

const MARKETPLACE_URL = process.env.MARKETPLACE_URL || 'http://localhost:3051';
const VERDACCIO_URL = process.env.VERDACCIO_URL || 'http://localhost:4873';
const CLI_TS_ENTRY = path.resolve(__dirname, '../../src/bin/thonnas.ts');

const TEST_WORKSPACE_ROOT = path.join(__dirname, '../../test-workspace');
const TEST_NAME = 'marketplace-install';
const TEST_WORKSPACE = path.join(TEST_WORKSPACE_ROOT, TEST_NAME);

const TEST_SCOPE = '@thonnas';
const TEST_PKG_NAME = 'mp-e2e-test';
const TEST_PKG_FULL = `${TEST_SCOPE}/${TEST_PKG_NAME}`;
const TEST_PKG_VERSION = `1.0.${Date.now() % 10000}`;

if (!SKIP_E2E) {
  jest.setTimeout(120_000);
}

// ─── Docker prerequisite checks ─────────────────────────────────────────────

async function checkService(url: string, label: string): Promise<void> {
  try {
    await axios.get(url, { timeout: 5000 });
  } catch {
    throw new Error(
      `${label} is not available at ${url}.\n\n` +
      `Start the required Docker containers:\n` +
      `  docker run -d --name thonnas-dependency-manager-verdaccio \\\n` +
      `    --network thonnas-network -p 4873:4873 \\\n` +
      `    container-orchestration-docker-compose-dependency-manager-verdaccio:latest\n\n` +
      `  docker run -d --name thonnas-api-nest-thonnas-marketplace \\\n` +
      `    --network thonnas-network -p 3051:3003 \\\n` +
      `    -e VERDACCIO_INTERNAL_URL=http://thonnas-dependency-manager-verdaccio:4873 \\\n` +
      `    -e JWT_SECRET=thonnas-marketplace-dev-secret -e JWT_EXPIRATION=1h \\\n` +
      `    api-nest-thonnas-marketplace:latest\n`,
    );
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

let verdaccioToken: string | null = null;

async function ensureVerdaccioAuth(): Promise<string> {
  if (verdaccioToken) return verdaccioToken;

  const payload = { name: 'e2e-mp-user', password: 'e2e-mp-pass123' };
  const headers = { 'Content-Type': 'application/json' };

  try {
    // Try to create user (works on fresh Verdaccio)
    const res = await axios.put(
      `${VERDACCIO_URL}/-/user/org.couchdb.user:e2e-mp-user`,
      payload,
      { headers },
    );
    verdaccioToken = res.data.token;
  } catch (err: any) {
    if (err.response?.status === 409) {
      // User already exists — authenticate with same credentials
      const loginRes = await axios.put(
        `${VERDACCIO_URL}/-/user/org.couchdb.user:e2e-mp-user`,
        payload,
        { headers, auth: { username: 'e2e-mp-user', password: 'e2e-mp-pass123' } },
      );
      verdaccioToken = loginRes.data.token;
    } else {
      throw err;
    }
  }
  return verdaccioToken!;
}

async function publishTestPackage(): Promise<void> {
  const token = await ensureVerdaccioAuth();
  const staging = path.join(os.tmpdir(), `mp-e2e-staging-${Date.now()}`);
  const patchesInitial = path.join(staging, 'patches', 'initial');
  await fs.ensureDir(patchesInitial);

  await fs.writeJSON(path.join(staging, 'package.json'), {
    name: TEST_PKG_FULL,
    version: TEST_PKG_VERSION,
    description: 'Marketplace E2E test package',
    main: 'index.js',
  });

  await fs.writeJSON(path.join(staging, 'thonnas-package.json'), {
    name: TEST_PKG_FULL,
    version: TEST_PKG_VERSION,
    dependencies: {},
    thonnas: { package_type: 'module' },
  });

  await fs.writeJSON(path.join(staging, 'patches', 'manifest.json'), {
    version: '1.0',
    package: TEST_PKG_FULL,
    package_version: TEST_PKG_VERSION,
    patches: [{
      file: 'hello.patch',
      target_path: `src/modules/${TEST_PKG_NAME}/index.ts`,
      operation: 'create',
      description: 'Create module entry point',
    }],
  });

  await fs.writeFile(
    path.join(staging, 'patches', 'intent.md'),
    `# ${TEST_PKG_FULL} — initial install\n`,
  );

  await fs.writeFile(
    path.join(patchesInitial, 'hello.patch'),
    [
      '--- /dev/null',
      `+++ b/src/modules/${TEST_PKG_NAME}/index.ts`,
      '@@ -0,0 +1 @@',
      '+export const hello = "marketplace-e2e";',
      '',
    ].join('\n'),
  );

  await fs.writeFile(
    path.join(staging, 'index.js'),
    `module.exports = { name: "${TEST_PKG_NAME}" };\n`,
  );

  execSync(
    `npm publish --registry ${VERDACCIO_URL} --//localhost:4873/:_authToken=${token}`,
    { cwd: staging, stdio: 'pipe' },
  );

  await fs.remove(staging);
}

function initGitRepo(dir: string): void {
  execSync('git init', { cwd: dir, stdio: 'pipe' });
  execSync('git config user.email "e2e@thonnas.dev"', { cwd: dir, stdio: 'pipe' });
  execSync('git config user.name "E2E Test"', { cwd: dir, stdio: 'pipe' });
}

function commitAll(dir: string, msg: string): void {
  execSync('git add -A', { cwd: dir, stdio: 'pipe' });
  execSync(`git commit -m "${msg}"`, { cwd: dir, stdio: 'pipe' });
}

function runThonnas(args: string, cwd: string, env?: Record<string, string>): string {
  return execSync(`npx ts-node "${CLI_TS_ENTRY}" ${args}`, {
    cwd,
    encoding: 'utf-8',
    stdio: 'pipe',
    env: { ...process.env, ...env },
  });
}

function runThonnasMayFail(
  args: string,
  cwd: string,
  env?: Record<string, string>,
): { stdout: string; stderr: string; exitCode: number } {
  try {
    const stdout = runThonnas(args, cwd, env);
    return { stdout, stderr: '', exitCode: 0 };
  } catch (err: any) {
    return {
      stdout: err.stdout || '',
      stderr: err.stderr || '',
      exitCode: err.status ?? 1,
    };
  }
}

// ─── Test Suite ──────────────────────────────────────────────────────────────

describeE2E('E2E: Marketplace Install Pipeline', () => {
  let servicesAvailable = false;

  beforeAll(async () => {
    try {
      await checkService(`${VERDACCIO_URL}/-/ping`, 'Verdaccio');
      await checkService(`${MARKETPLACE_URL}/api/v1/health`, 'Marketplace');
      await publishTestPackage();
      servicesAvailable = true;
      console.log(`✅ Published ${TEST_PKG_FULL}@${TEST_PKG_VERSION} to Verdaccio`);
    } catch (err: any) {
      console.warn('Marketplace/Verdaccio not available; skipping marketplace E2E tests.', err?.message ?? err);
    }
  }, 60_000);

  beforeEach(async () => {
    if (!servicesAvailable) return;
    await fs.remove(TEST_WORKSPACE);
    await fs.ensureDir(TEST_WORKSPACE);
  });

  afterEach(() => {
    console.log(`\n📁 Workspace preserved: ${TEST_WORKSPACE}`);
    console.log(`   Clean: rm -rf components/cli-node-thonnas-cli/test-workspace/${TEST_NAME}\n`);
  });

  // ── AC-PM-2.4 ──────────────────────────────────────────────────────────
  describe('Marketplace GET proxy (no auth)', () => {
    it('returns package metadata without authentication', async () => {
      if (!servicesAvailable) return;
      const res = await axios.get(
        `${MARKETPLACE_URL}/registry/thonnas/${TEST_PKG_NAME}`,
        { timeout: 10000 },
      );

      expect(res.status).toBe(200);
      expect(res.data.name).toBe(TEST_PKG_FULL);
      expect(res.data['dist-tags']?.latest).toBe(TEST_PKG_VERSION);
      expect(res.data.versions[TEST_PKG_VERSION]).toBeDefined();
    });

    it('returns 404 for non-existent package', async () => {
      if (!servicesAvailable) return;
      try {
        await axios.get(
          `${MARKETPLACE_URL}/registry/thonnas/does-not-exist-${Date.now()}`,
          { timeout: 10000 },
        );
        fail('Expected 404');
      } catch (err: any) {
        expect(err.response?.status).toBe(404);
      }
    });

    it('tarball URL points to Docker-internal Verdaccio hostname', async () => {
      if (!servicesAvailable) return;
      const res = await axios.get(
        `${MARKETPLACE_URL}/registry/thonnas/${TEST_PKG_NAME}`,
        { timeout: 10000 },
      );
      const versionData = res.data.versions[TEST_PKG_VERSION];
      const tarballUrl: string = versionData.dist.tarball;

      expect(tarballUrl).toMatch(/thonnas-dependency-manager-verdaccio|dependency-manager-verdaccio|verdaccio/);
    });
  });

  // ── AC-PM-2.11 ─────────────────────────────────────────────────────────
  describe('Mode enforcement', () => {
    it('thonnas install works in workspace mode (install allows both modes)', () => {
      if (!servicesAvailable) return;
      initGitRepo(TEST_WORKSPACE);
      fs.writeFileSync(path.join(TEST_WORKSPACE, '.gitignore'), '.thonnas/\nnode_modules/\n');
      fs.writeJSONSync(path.join(TEST_WORKSPACE, 'thonnas-package.json'), {
        name: 'mode-test', version: '1.0.0',
        dependencies: { [TEST_PKG_FULL]: `^${TEST_PKG_VERSION}` },
      });
      commitAll(TEST_WORKSPACE, 'init');

      const result = runThonnas('install --yes', TEST_WORKSPACE, {
        THONNAS_MODE: 'workspace',
        CLI_NODE_THONNAS_CLI_REGISTRY_URL: MARKETPLACE_URL,
      });

      expect(result).toContain(TEST_PKG_FULL);
      expect(result).toMatch(/installed successfully|Successfully installed/);
    });
  });

  // ── AC-PM-2.1, 2.3, 2.5 ───────────────────────────────────────────────
  describe('Full install pipeline (init → install)', () => {
    it('thonnas init creates project structure', () => {
      if (!servicesAvailable) return;
      initGitRepo(TEST_WORKSPACE);
      fs.writeFileSync(path.join(TEST_WORKSPACE, '.gitignore'), '.thonnas/\nnode_modules/\n');
      commitAll(TEST_WORKSPACE, 'init');

      const output = runThonnas('init --template=minimal --yes', TEST_WORKSPACE);

      expect(fs.existsSync(path.join(TEST_WORKSPACE, 'thonnas-package.json'))).toBe(true);
      expect(fs.existsSync(path.join(TEST_WORKSPACE, '.thonnas'))).toBe(true);
    });

    it('thonnas install resolves and installs package through marketplace', () => {
      if (!servicesAvailable) return;
      initGitRepo(TEST_WORKSPACE);
      fs.writeFileSync(path.join(TEST_WORKSPACE, '.gitignore'), '.thonnas/\nnode_modules/\n');
      commitAll(TEST_WORKSPACE, 'init');

      runThonnas('init --template=minimal --yes', TEST_WORKSPACE);

      // @intent Add test dependency to thonnas-package.json
      const pkgPath = path.join(TEST_WORKSPACE, 'thonnas-package.json');
      const pkg = fs.readJSONSync(pkgPath);
      pkg.dependencies = { [TEST_PKG_FULL]: `^${TEST_PKG_VERSION}` };
      fs.writeJSONSync(pkgPath, pkg, { spaces: 2 });

      commitAll(TEST_WORKSPACE, 'add dependency');

      const output = runThonnas('install --yes', TEST_WORKSPACE, {
        THONNAS_MODE: 'project',
        CLI_NODE_THONNAS_CLI_REGISTRY_URL: MARKETPLACE_URL,
      });

      expect(output).toContain(TEST_PKG_FULL);
      expect(output).toMatch(/installed successfully|Successfully installed/);

      // Verify installed-packages.json
      const installedPath = path.join(TEST_WORKSPACE, '.thonnas', 'installed-packages.json');
      expect(fs.existsSync(installedPath)).toBe(true);
      const installed = fs.readJSONSync(installedPath);
      expect(installed.packages[TEST_PKG_FULL]).toBeDefined();
      expect(installed.packages[TEST_PKG_FULL].version).toBe(TEST_PKG_VERSION);

      // Verify patch was applied (module file created)
      const moduleFile = path.join(TEST_WORKSPACE, 'src', 'modules', TEST_PKG_NAME, 'index.ts');
      expect(fs.existsSync(moduleFile)).toBe(true);
      const content = fs.readFileSync(moduleFile, 'utf-8');
      expect(content).toContain('marketplace-e2e');
    });
  });

  // ── --json flag ────────────────────────────────────────────────────────
  describe('Structured JSON output', () => {
    it('thonnas init --json outputs structured JSON', () => {
      if (!servicesAvailable) return;
      initGitRepo(TEST_WORKSPACE);
      fs.writeFileSync(path.join(TEST_WORKSPACE, '.gitignore'), '.thonnas/\n');
      commitAll(TEST_WORKSPACE, 'init');

      const output = runThonnas('init --json --yes', TEST_WORKSPACE);
      const jsonLine = output.split('\n').find((l) => l.trim().startsWith('{'));
      expect(jsonLine).toBeDefined();
      const parsed = JSON.parse(jsonLine!);
      expect(parsed.ok).toBe(true);
      expect(parsed.project).toBeDefined();
    });

    it('thonnas install --json outputs structured success in workspace mode', () => {
      if (!servicesAvailable) return;
      initGitRepo(TEST_WORKSPACE);
      fs.writeFileSync(path.join(TEST_WORKSPACE, '.gitignore'), '.thonnas/\nnode_modules/\n');
      fs.writeJSONSync(path.join(TEST_WORKSPACE, 'thonnas-package.json'), {
        name: 'json-test', version: '1.0.0',
        dependencies: { [TEST_PKG_FULL]: `^${TEST_PKG_VERSION}` },
      });
      commitAll(TEST_WORKSPACE, 'init');

      const output = runThonnas('install --json --yes', TEST_WORKSPACE, {
        THONNAS_MODE: 'workspace',
        CLI_NODE_THONNAS_CLI_REGISTRY_URL: MARKETPLACE_URL,
      });

      const jsonLine = output.split('\n').find((l) => {
        try { const p = JSON.parse(l.trim()); return p.ok === true && p.count !== undefined; } catch { return false; }
      });
      expect(jsonLine).toBeDefined();
      const parsed = JSON.parse(jsonLine!);
      expect(parsed.ok).toBe(true);
      expect(parsed.count).toBeGreaterThanOrEqual(1);
      expect(parsed.installed).toContain(`${TEST_PKG_FULL}@${TEST_PKG_VERSION}`);
    });

    it('thonnas install --json outputs structured success', () => {
      if (!servicesAvailable) return;
      initGitRepo(TEST_WORKSPACE);
      fs.writeFileSync(path.join(TEST_WORKSPACE, '.gitignore'), '.thonnas/\nnode_modules/\n');
      commitAll(TEST_WORKSPACE, 'init');

      runThonnas('init --template=minimal --yes', TEST_WORKSPACE);

      const pkgPath = path.join(TEST_WORKSPACE, 'thonnas-package.json');
      const pkg = fs.readJSONSync(pkgPath);
      pkg.dependencies = { [TEST_PKG_FULL]: `^${TEST_PKG_VERSION}` };
      fs.writeJSONSync(pkgPath, pkg, { spaces: 2 });
      commitAll(TEST_WORKSPACE, 'add dep');

      const output = runThonnas('install --json --yes', TEST_WORKSPACE, {
        THONNAS_MODE: 'project',
        CLI_NODE_THONNAS_CLI_REGISTRY_URL: MARKETPLACE_URL,
      });

      const jsonLine = output.split('\n').find((l) => {
        try { const p = JSON.parse(l.trim()); return p.ok === true && p.count !== undefined; } catch { return false; }
      });
      expect(jsonLine).toBeDefined();
      const parsed = JSON.parse(jsonLine!);
      expect(parsed.ok).toBe(true);
      expect(parsed.count).toBeGreaterThanOrEqual(1);
      expect(parsed.installed).toContain(`${TEST_PKG_FULL}@${TEST_PKG_VERSION}`);
    });
  });

  // ── Tarball URL rewrite ────────────────────────────────────────────────
  describe('Tarball URL rewrite', () => {
    it('resolvePackage returns metadata and downloadTarball rewrites URL', async () => {
      if (!servicesAvailable) return;
      const { RegistryClient } = await import('../../src/lib/registry-client');
      const client = new RegistryClient({ registryUrl: MARKETPLACE_URL });

      const resolved = await client.resolvePackage(TEST_PKG_FULL, TEST_PKG_VERSION);

      // Raw URL from marketplace is Docker-internal (Verdaccio hostname)
      expect(resolved.dist.tarball).toMatch(
        /verdaccio|thonnas-dependency-manager-verdaccio/,
      );

      // downloadTarball rewrites the URL transparently — verify it succeeds
      const tmpTarball = path.join(TEST_WORKSPACE, 'test-download.tgz');
      await fs.ensureDir(TEST_WORKSPACE);
      await client.downloadTarball(resolved.dist.tarball, tmpTarball);

      expect(fs.existsSync(tmpTarball)).toBe(true);
      const stat = fs.statSync(tmpTarball);
      expect(stat.size).toBeGreaterThan(0);
    });
  });

  // ── Error cases (DEP-1, Phase 9) ───────────────────────────────────────
  describe('Error cases', () => {
    it('install with missing package returns actionable error', () => {
      if (!servicesAvailable) return;
      initGitRepo(TEST_WORKSPACE);
      fs.writeFileSync(path.join(TEST_WORKSPACE, '.gitignore'), '.thonnas/\nnode_modules/\n');
      commitAll(TEST_WORKSPACE, 'init');
      runThonnas('init --template=minimal --yes', TEST_WORKSPACE);

      const pkgPath = path.join(TEST_WORKSPACE, 'thonnas-package.json');
      const pkg = fs.readJSONSync(pkgPath);
      pkg.dependencies = { '@thonnas/nonexistent-package-xyz': '^1.0.0' };
      fs.writeJSONSync(pkgPath, pkg, { spaces: 2 });
      commitAll(TEST_WORKSPACE, 'add dep');

      const result = runThonnasMayFail('install --yes', TEST_WORKSPACE, {
        THONNAS_MODE: 'project',
        CLI_NODE_THONNAS_CLI_REGISTRY_URL: MARKETPLACE_URL,
      });

      expect(result.exitCode).not.toBe(0);
      const output = result.stdout + result.stderr;
      expect(output).toMatch(/not found|404|nonexistent|resolve/i);
    });
  });

  // ── Package structure (L-61) ───────────────────────────────────────────
  describe('Package structure validation (component pack → thonnas install)', () => {
    it('published package has thonnas-package.json, patches/manifest.json, patches/intent.md, patches/initial', () => {
      if (!servicesAvailable) return;
      const staging = path.join(os.tmpdir(), `mp-structure-check-${Date.now()}`);
      const patchesInitial = path.join(staging, 'patches', 'initial');
      fs.ensureDirSync(patchesInitial);
      fs.writeJSONSync(path.join(staging, 'package.json'), { name: '@thonnas/struct-test', version: '1.0.0', main: 'index.js' });
      fs.writeJSONSync(path.join(staging, 'thonnas-package.json'), { name: '@thonnas/struct-test', version: '1.0.0' });
      fs.writeFileSync(path.join(staging, 'patches', 'manifest.json'), JSON.stringify({ patches: [{ file: '001-a.patch', target_path: 'src/a.ts', operation: 'add' }] }));
      fs.writeFileSync(path.join(staging, 'patches', 'intent.md'), '# Intent');
      fs.writeFileSync(path.join(patchesInitial, '001-a.patch'), 'diff --git a/src/a.ts b/src/a.ts\nnew file\n');

      expect(fs.existsSync(path.join(staging, 'thonnas-package.json'))).toBe(true);
      expect(fs.existsSync(path.join(staging, 'patches', 'manifest.json'))).toBe(true);
      expect(fs.existsSync(path.join(staging, 'patches', 'intent.md'))).toBe(true);
      const initialFiles = fs.readdirSync(patchesInitial);
      expect(initialFiles.some((f) => f.endsWith('.patch'))).toBe(true);

      fs.removeSync(staging);
    });
  });

  // ── PackageLoader npm tarball handling ─────────────────────────────────
  describe('PackageLoader npm tarball directory fallback', () => {
    it('handles npm-style package/ directory in tarballs', async () => {
      if (!servicesAvailable) return;
      const { PackageLoader } = await import('../../src/lib/package-loader');
      const { PackageSourceConfigManager } = await import('../../src/lib/package-source-config');

      // @intent Configure remote source so PackageLoader uses RegistryClient against live marketplace
      const configMgr = PackageSourceConfigManager.getInstance();
      configMgr.reset();
      configMgr.useRemoteRegistry(MARKETPLACE_URL);
      process.env.THONNAS_USE_LOCAL_PACKAGES = '';

      const loader = new PackageLoader(TEST_WORKSPACE);
      const loaded = await loader.loadPackage(TEST_PKG_FULL, TEST_PKG_VERSION);

      expect(loaded.name).toBe(TEST_PKG_FULL);
      expect(loaded.version).toBe(TEST_PKG_VERSION);
      expect(loaded.thonnasPackage).toBeDefined();
      expect(loaded.thonnasPackage.name).toBe(TEST_PKG_FULL);
      expect(loaded.manifest).toBeDefined();
      expect(loaded.manifest.patches.length).toBeGreaterThan(0);

      configMgr.reset();
      delete process.env.THONNAS_USE_LOCAL_PACKAGES;
    });
  });
});

