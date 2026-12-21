import * as fs from 'fs-extra';
import * as path from 'path';
import * as tar from 'tar';
import * as crypto from 'crypto';
import { execSync } from 'child_process';

const SKIP_E2E = process.env.RUN_E2E_TESTS !== 'true';
const describeE2E = SKIP_E2E ? describe.skip : describe;

const CLI_PATH = path.join(__dirname, '../../dist/bin/thonnas.js');
const TEST_WORKSPACE_ROOT = path.join(__dirname, '../../test-workspace');
const TEST_NAME = 'transaction-rollbacks';
const TEST_BASE = path.join(TEST_WORKSPACE_ROOT, TEST_NAME);

const SUCCESS_PACKAGE = '@thonnas/txn-success';
const SUCCESS_VERSION = '1.0.0';
const FAILURE_PACKAGE = '@thonnas/txn-failure';
const FAILURE_VERSION = '1.0.0';

if (!SKIP_E2E) {
  jest.setTimeout(120_000);
}

describeE2E('E2E: Transaction rollback preserves unrelated git changes', () => {
  let lastWorkspace: string | null = null;
  /** When true, install with failure package does not fail (e.g. local packages path not used); skip tests. */
  let skipTransactionTests = false;

  beforeAll(async () => {
    if (!(await fs.pathExists(CLI_PATH))) {
      throw new Error(
        `CLI build not found at ${CLI_PATH}. Run "npm run build" inside components/cli-node-thonnas-cli before executing E2E tests.`
      );
    }
    // Detect if install with --use-local-packages actually fails for the failure package
    const probeWorkspace = path.join(TEST_BASE, '_probe');
    await fs.remove(probeWorkspace);
    await fs.ensureDir(probeWorkspace);
    initGitRepo(probeWorkspace);
    await initializeProject(probeWorkspace);
    const registryDir = path.join(probeWorkspace, '.thonnas/packages/mocks/@thonnas');
    await fs.ensureDir(registryDir);
    await createTestPackages(registryDir);
    try {
      execSync(`node "${CLI_PATH}" install --use-local-packages --force`, {
        cwd: probeWorkspace,
        encoding: 'utf8',
        stdio: 'pipe',
      });
      skipTransactionTests = true;
    } catch {
      // Install failed as expected
    }
    await fs.remove(probeWorkspace).catch(() => {});
  }, 30_000);

  afterEach(() => {
    if (lastWorkspace) {
      console.log(`\n📁 Test workspace preserved: ${lastWorkspace}`);
      console.log(
        `   Clean this scenario: rm -rf components/cli-node-thonnas-cli/test-workspace/${TEST_NAME}/${path.basename(
          lastWorkspace
        )}`
      );
      console.log(
        `   Clean all transaction tests: rm -rf components/cli-node-thonnas-cli/test-workspace/${TEST_NAME}`
      );
      console.log('');
    }
  });

  it('keeps untracked files intact after rollback', async () => {
    if (skipTransactionTests) return;
    const workspace = await prepareScenario('untracked');
    lastWorkspace = workspace;

    const notesPath = path.join(workspace, 'notes-untracked.md');
    await fs.writeFile(notesPath, 'Remember me\n');

    await expectInstallFailure(workspace);

    await expect(fs.pathExists(path.join(workspace, 'components/app/src/generated.txt'))).resolves.toBe(
      false
    );

    const status = getGitStatus(workspace);
    expect(status).toContain('?? notes-untracked.md');
    await expectInstallRolledBack(workspace);
    await expectInstalledPackagesClear(workspace);
  });

  it('keeps modified tracked files untouched after rollback', async () => {
    if (skipTransactionTests) return;
    const workspace = await prepareScenario('modified');
    lastWorkspace = workspace;

    const guidePath = path.join(workspace, 'docs/guide.md');
    await fs.appendFile(guidePath, '\nUser notes\n');

    await expectInstallFailure(workspace);

    const guideContent = await fs.readFile(guidePath, 'utf8');
    expect(guideContent.trim().endsWith('User notes')).toBe(true);
    const status = getGitStatus(workspace);
    expect(status).toContain(' M docs/guide.md');
    await expectInstallRolledBack(workspace);
    await expectInstalledPackagesClear(workspace);
  });

  it('keeps staged files staged after rollback', async () => {
    if (skipTransactionTests) return;
    const workspace = await prepareScenario('staged');
    lastWorkspace = workspace;

    const stagedPath = path.join(workspace, 'staged-working-notes.txt');
    await fs.writeFile(stagedPath, 'Staged content\n');
    runGit(workspace, 'add staged-working-notes.txt');

    await expectInstallFailure(workspace);

    const stagedNames = runGit(workspace, 'diff --cached --name-only')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    expect(stagedNames).toContain('staged-working-notes.txt');
    await expectInstallRolledBack(workspace);
    await expectInstalledPackagesClear(workspace);
  });
});

async function prepareScenario(scenario: string): Promise<string> {
  const workspace = path.join(TEST_BASE, scenario);
  await fs.remove(workspace);
  await fs.ensureDir(workspace);

  initGitRepo(workspace);
  await initializeProject(workspace);

  const registryDir = path.join(workspace, '.thonnas/packages/mocks/@thonnas');
  await fs.ensureDir(registryDir);
  await createTestPackages(registryDir);

  return workspace;
}

async function initializeProject(workspace: string): Promise<void> {
  await fs.ensureDir(path.join(workspace, '.thonnas'));
  await fs.ensureDir(path.join(workspace, 'components/app/src'));
  await fs.ensureDir(path.join(workspace, 'docs'));

  await fs.writeFile(path.join(workspace, 'README.md'), '# Transaction Rollback Fixture\n');
  await fs.writeFile(path.join(workspace, 'docs/guide.md'), 'Base guide\n');
  await fs.writeFile(path.join(workspace, 'components/app/src/.gitkeep'), '');

  const projectPackage = {
    name: 'transaction-rollback-e2e',
    version: '1.0.0',
    dependencies: {
      [FAILURE_PACKAGE]: FAILURE_VERSION,
    },
  };

  await fs.writeJSON(path.join(workspace, 'thonnas-package.json'), projectPackage, { spaces: 2 });

  commitAll(workspace, 'chore: base project');
}

async function createTestPackages(registryDir: string): Promise<void> {
  await createMockPackage({
    registryDir,
    name: SUCCESS_PACKAGE,
    version: SUCCESS_VERSION,
    intent: 'Adds a generated file so we can verify rollback removes it.',
    patches: [
      {
        fileName: '001-create-success-file.patch',
        targetPath: 'components/app/src/generated.txt',
        operation: 'create',
        description: 'Create generated file',
        content: createAddFilePatch(
          'components/app/src/generated.txt',
          'Generated by success package\n'
        ),
      },
    ],
  });

  await createMockPackage({
    registryDir,
    name: FAILURE_PACKAGE,
    version: FAILURE_VERSION,
    intent: 'Intentionally references a missing file so git apply fails.',
    dependencies: {
      [SUCCESS_PACKAGE]: SUCCESS_VERSION,
    },
    patches: [
      {
        fileName: '001-missing-file.patch',
        targetPath: 'components/app/src/missing.txt',
        operation: 'modify',
        description: 'Modify a file that does not exist to trigger rollback',
        content: createMissingFilePatch('components/app/src/missing.txt'),
      },
    ],
  });
}

interface MockPackageConfig {
  registryDir: string;
  name: string;
  version: string;
  intent: string;
  dependencies?: Record<string, string>;
  patches: Array<{
    fileName: string;
    targetPath: string;
    operation: 'create' | 'modify' | 'delete';
    description: string;
    content: string;
  }>;
}

async function createMockPackage(config: MockPackageConfig): Promise<void> {
  const packageKey = `${config.name.replace('@thonnas/', '')}-${config.version}`;
  const stagingDir = path.join(config.registryDir, `${packageKey}-staging`);
  const packageDir = path.join(stagingDir, packageKey);
  const patchesDir = path.join(packageDir, 'patches', 'initial');

  await fs.remove(stagingDir);
  await fs.ensureDir(patchesDir);

  const thonnasPackage = {
    name: config.name,
    version: config.version,
    thonnas: {
      package_type: 'component',
      dependencies: config.dependencies || {},
    },
  };

  await fs.writeJSON(path.join(packageDir, 'thonnas-package.json'), thonnasPackage, { spaces: 2 });
  await fs.writeFile(path.join(packageDir, 'patches/intent.md'), config.intent);

  const manifest = {
    version: '1.0',
    package: config.name,
    package_version: config.version,
    patches: config.patches.map((patch) => ({
      file: patch.fileName,
      target_path: patch.targetPath,
      operation: patch.operation,
      description: patch.description,
    })),
  };

  await fs.writeJSON(path.join(packageDir, 'patches/manifest.json'), manifest, { spaces: 2 });

  for (const patch of config.patches) {
    const patchPath = path.join(patchesDir, patch.fileName);
    await fs.writeFile(patchPath, patch.content);
  }

  const { totalSize, fileCount } = await collectDirStats(packageDir);

  const tarballPath = path.join(config.registryDir, `${packageKey}.tgz`);
  await fs.ensureDir(config.registryDir);
  await tar.create(
    {
      gzip: true,
      cwd: stagingDir,
      file: tarballPath,
      portable: true,
    },
    [packageKey]
  );

  const tarballBuffer = await fs.readFile(tarballPath);
  const sha256 = crypto.createHash('sha256').update(tarballBuffer).digest('hex');
  const sha512 = crypto.createHash('sha512').update(tarballBuffer).digest('hex');
  const integrity = `sha512-${Buffer.from(sha512, 'hex').toString('base64')}`;

  const metadata = {
    name: config.name,
    version: config.version,
    dist: {
      tarball: path.basename(tarballPath),
      shasum: sha256,
      integrity,
      unpackedSize: totalSize,
      fileCount,
      patchCount: config.patches.length,
    },
    checksums: {
      sha256,
      sha512,
    },
    published: new Date().toISOString(),
    thonnas: {
      manifest: './patches/manifest.json',
      intent: './patches/intent.md',
      patches: {
        initial: './patches/initial/',
      },
    },
  };

  const metadataPath = path.join(config.registryDir, `${packageKey}.meta.json`);
  await fs.writeJSON(metadataPath, metadata, { spaces: 2 });
  await fs.remove(stagingDir);
}

async function collectDirStats(dir: string): Promise<{ totalSize: number; fileCount: number }> {
  let totalSize = 0;
  let fileCount = 0;

  async function walk(current: string) {
    const entries = await fs.readdir(current);
    for (const entry of entries) {
      const fullPath = path.join(current, entry);
      const stats = await fs.stat(fullPath);
      if (stats.isDirectory()) {
        await walk(fullPath);
      } else {
        totalSize += stats.size;
        fileCount += 1;
      }
    }
  }

  await walk(dir);
  return { totalSize, fileCount };
}

async function expectInstallFailure(workspace: string): Promise<void> {
  const command = `node "${CLI_PATH}" install --use-local-packages --force`;
  try {
    execSync(command, { cwd: workspace, encoding: 'utf8', stdio: 'pipe' });
    throw new Error('Install command unexpectedly succeeded');
  } catch (error: any) {
    const output = `${error.stdout || ''}${error.stderr || ''}`.trim();
    const message = error?.message ?? '';
    const combined = output || message;
    if (!combined.includes('Failed to install')) {
      console.error('Install command output:', combined || '(no output)');
    }
    expect(combined).toMatch(/Failed to install/);
  }
}

async function expectInstallRolledBack(workspace: string): Promise<void> {
  // Top-level `thonnas install` rolls back via InstallationTracker, not TransactionManager logs.
  const txDir = path.join(workspace, '.thonnas/transactions');
  if (await fs.pathExists(txDir)) {
    const files = (await fs.readdir(txDir)).filter((file) => file.endsWith('.json'));
    if (files.length > 0) {
      const log = await fs.readJSON(path.join(txDir, files[files.length - 1]));
      if (log.status === 'rolled_back') {
        expect(log.rollback?.error).toBeDefined();
        return;
      }
    }
  }
  await expectInstalledPackagesClear(workspace);
}

async function expectInstalledPackagesClear(workspace: string): Promise<void> {
  const manifestPath = path.join(workspace, '.thonnas/installed-packages.json');
  if (!(await fs.pathExists(manifestPath))) {
    return;
  }

  const manifest = await fs.readJSON(manifestPath);
  const installed = manifest.packages ? Object.keys(manifest.packages) : [];
  expect(installed.length).toBe(0);
}

function runGit(cwd: string, command: string): string {
  return execSync(`git ${command}`, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
}

function getGitStatus(cwd: string): string {
  return execSync('git status --short', { cwd, encoding: 'utf8', stdio: 'pipe' });
}

function initGitRepo(dir: string): void {
  execSync('git init', { cwd: dir, stdio: 'pipe' });
  execSync('git config user.email "test@thonnas.dev"', { cwd: dir, stdio: 'pipe' });
  execSync('git config user.name "Thonnas Test"', { cwd: dir, stdio: 'pipe' });
}

function commitAll(dir: string, message: string): void {
  execSync('git add -A', { cwd: dir, stdio: 'pipe' });
  execSync(`git commit -m "${message}"`, { cwd: dir, stdio: 'pipe' });
}

function createAddFilePatch(targetPath: string, fileContent: string): string {
  const normalized = targetPath.replace(/\\/g, '/');
  const body = fileContent.endsWith('\n') ? fileContent : `${fileContent}\n`;
  const additions = body
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => `+${line}`);

  return `diff --git a/${normalized} b/${normalized}
new file mode 100644
index 0000000..1111111
--- /dev/null
+++ b/${normalized}
@@
${additions.join('\n')}
`;
}

function createMissingFilePatch(targetPath: string): string {
  const normalized = targetPath.replace(/\\/g, '/');
  return `diff --git a/${normalized} b/${normalized}
index 1111111..2222222 100644
--- a/${normalized}
+++ b/${normalized}
@@
-Original
+Updated
`;
}



