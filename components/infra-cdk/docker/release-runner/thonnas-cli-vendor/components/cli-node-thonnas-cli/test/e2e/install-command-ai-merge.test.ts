/**
 * E2E Tests: AI-assisted merge for `thonnas install` and `thonnas component install`
 *
 * These tests spin up an isolated workspace, create a mock package tarball with a patch that
 * intentionally fails git apply, and verify that Codellama (or another configured provider)
 * resolves the conflict via Tier 3/Tier 4 AI merge.
 *
 * Run manually:
 *   RUN_E2E_TESTS=true npm test -- test/e2e/install-command-ai-merge.test.ts
 *
 * Requirements:
 * - `npm run build` (CLI must be compiled to dist/)
 * - Uses the mock ai-provider lib (no Ollama required)
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import * as crypto from 'crypto';
import { execSync } from 'child_process';
import * as tar from 'tar';

const SKIP_E2E = process.env.RUN_E2E_TESTS !== 'true';
const describeE2E = SKIP_E2E ? describe.skip : describe;

const TEST_ROOT = path.join(os.tmpdir(), 'thonnas-install-ai-e2e');
const CLI_PATH = path.join(__dirname, '../../dist/bin/thonnas.js');
const MOCK_AI_LIB = path.join(
  __dirname,
  '../../src/lib/__tests__/fixtures/ai-provider-host/mock-lib',
);

function runCLI(command: string, cwd: string): string {
  if (!fs.existsSync(CLI_PATH)) {
    throw new Error(`CLI not found at ${CLI_PATH}. Run 'npm run build' in cli-node-thonnas-cli.`);
  }

  try {
    return execSync(`node "${CLI_PATH}" ${command}`, {
      cwd,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (error: any) {
    const stdout = (error.stdout as string) || '';
    const stderr = (error.stderr as string) || '';
    return `${stdout}${stderr}` || error.message;
  }
}

async function initGitRepo(dir: string) {
  execSync('git init', { cwd: dir, stdio: 'pipe' });
  execSync('git config user.email "test@example.com"', { cwd: dir, stdio: 'pipe' });
  execSync('git config user.name "AI E2E Tester"', { cwd: dir, stdio: 'pipe' });
  await fs.writeFile(path.join(dir, '.gitkeep'), '');
  execSync('git add .', { cwd: dir, stdio: 'pipe' });
  execSync('git commit -m "Initial workspace commit"', { cwd: dir, stdio: 'pipe' });
}

async function createMockAiPackage(workspace: string) {
  const registryDir = path.join(workspace, '.thonnas/packages/mocks/@thonnas');
  await fs.ensureDir(registryDir);

  const packageName = '@thonnas/ai-conflict';
  const packageKey = 'ai-conflict-1.0.0';
  const packageDir = path.join(workspace, 'tmp-package');
  await fs.remove(packageDir);
  await fs.ensureDir(packageDir);

  await fs.writeJSON(
    path.join(packageDir, 'package.json'),
    {
      name: packageName,
      version: '1.0.0',
      description: 'AI merge test package',
      main: 'index.js',
    },
    { spaces: 2 }
  );

  await fs.writeJSON(
    path.join(packageDir, 'thonnas-package.json'),
    {
      name: packageName,
      version: '1.0.0',
      thonnas: {
        dependencies: {},
      },
    },
    { spaces: 2 }
  );

  const patchesDir = path.join(packageDir, 'patches/initial');
  await fs.ensureDir(patchesDir);
  const manifest = {
    version: '1.0',
    package: packageName,
    package_version: '1.0.0',
    patches: [
      {
        file: '001-notes-conflict.patch',
        target_path: 'notes.md',
        operation: 'modify' as const,
        description: 'Insert important note after line2',
      },
    ],
  };
  await fs.writeJSON(path.join(packageDir, 'patches/manifest.json'), manifest, { spaces: 2 });
  await fs.writeFile(
    path.join(packageDir, 'patches/intent.md'),
    '# AI Merge Test\n\nInsert new note without losing user customization.'
  );

  const patchContent = `diff --git a/notes.md b/notes.md
--- a/notes.md
+++ b/notes.md
@@ -1,3 +1,4 @@
 line1
-line2
+line2
+line2.5 - added by ai-conflict package
 line3
`;
  await fs.writeFile(path.join(patchesDir, '001-notes-conflict.patch'), patchContent);

  // Create tarball
  const tarballPath = path.join(registryDir, `${packageKey}.tgz`);
  const stagingDir = path.join(workspace, '.tmp-tarball');
  const packageKeyDir = path.join(stagingDir, packageKey);
  await fs.remove(stagingDir);
  await fs.ensureDir(packageKeyDir);
  await fs.copy(packageDir, packageKeyDir);
  await tar.create(
    {
      gzip: true,
      file: tarballPath,
      cwd: stagingDir,
      portable: true,
    },
    [packageKey]
  );
  await fs.remove(stagingDir);

  const tarballBuffer = await fs.readFile(tarballPath);
  const sha256 = crypto.createHash('sha256').update(tarballBuffer).digest('hex');
  const sha512Buffer = crypto.createHash('sha512').update(tarballBuffer).digest();
  const sha512 = sha512Buffer.toString('hex');
  const integrity = `sha512-${sha512Buffer.toString('base64')}`;

  await fs.writeJSON(
    path.join(registryDir, `${packageKey}.meta.json`),
    {
      name: packageName,
      version: '1.0.0',
      description: 'AI merge test package',
      dist: {
        tarball: `.thonnas/packages/mocks/@thonnas/${packageKey}.tgz`,
        shasum: sha256,
        integrity,
        unpackedSize: tarballBuffer.length,
        fileCount: 5,
        patchCount: 1,
      },
      checksums: {
        sha256,
        sha512,
      },
      thonnas: {
        manifest: './patches/manifest.json',
        intent: './patches/intent.md',
        patches: {
          initial: './patches/initial',
          incremental: {},
        },
      },
    },
    { spaces: 2 }
  );

  // Optional: keep expanded folder for debugging
  const unpackedDir = path.join(registryDir, packageKey);
  await fs.remove(unpackedDir);
  await fs.copy(packageDir, unpackedDir);

  await fs.remove(packageDir);
}

async function bootstrapMockProvider(workspace: string): Promise<void> {
  await fs.ensureDir(path.join(workspace, '.thonnas', 'libs', 'ai-provider-mock'));
  await fs.copy(MOCK_AI_LIB, path.join(workspace, '.thonnas', 'libs', 'ai-provider-mock'));
  await fs.writeJSON(path.join(workspace, '.thonnas', 'ai-ready.json'), {
    provider: 'ai-provider-mock',
    version: '0.1.0',
    ready_at: new Date().toISOString(),
  });
}

async function setupProject(workspace: string) {
  await fs.ensureDir(workspace);
  await fs.ensureDir(path.join(workspace, '.thonnas'));
  // @intent Keep project root resolution inside this workspace (not the monorepo parent)
  await fs.ensureDir(path.join(workspace, 'components'));
  await bootstrapMockProvider(workspace);
  await createMockAiPackage(workspace);

  await fs.writeJSON(
    path.join(workspace, 'thonnas-package.json'),
    {
      name: 'ai-e2e-project',
      version: '1.0.0',
      thonnas: { package_type: 'project' },
      dependencies: {
        '@thonnas/ai-conflict': '1.0.0',
      },
    },
    { spaces: 2 }
  );

  await fs.writeFile(path.join(workspace, 'notes.md'), 'line1\nline2-custom\nline3\n');
  await fs.writeJSON(path.join(workspace, 'package.json'), { name: 'ai-e2e-project', version: '1.0.0' }, { spaces: 2 });
  await initGitRepo(workspace);
}

describeE2E('AI-assisted merge for install/component install', () => {
  afterAll(async () => {
    if (await fs.pathExists(TEST_ROOT)) {
      await fs.remove(TEST_ROOT);
    }
  });

  describe('thonnas install', () => {
    it(
      'merges conflicts via AI',
      async () => {
        const projectDir = path.join(TEST_ROOT, 'install');
        await fs.remove(projectDir);
        await setupProject(projectDir);

        const output = runCLI('install --use-local-packages --yes --skip-ai-validation', projectDir);

        expect(output).toContain('Successfully installed');
        expect(output).toMatch(/Tier 3: AI merge succeeded/i);

        const mergedNotes = await fs.readFile(path.join(projectDir, 'notes.md'), 'utf8');
        expect(mergedNotes).toContain('line2-custom');
        expect(mergedNotes).toContain('line2.5 - added by ai-conflict package');
      },
      180_000
    );
  });

  describe('thonnas component install', () => {
    it(
      'merges conflicts via AI',
      async () => {
        const projectDir = path.join(TEST_ROOT, 'component');
        await fs.remove(projectDir);
        await setupProject(projectDir);

        const output = runCLI(
          'component install @thonnas/ai-conflict@1.0.0 --use-local-packages --yes --skip-ai-validation',
          projectDir,
        );

        expect(output).toContain('installed successfully');
        expect(output).toMatch(/Tier 3: AI merge succeeded/i);

        const mergedNotes = await fs.readFile(path.join(projectDir, 'notes.md'), 'utf8');
        expect(mergedNotes).toContain('line2-custom');
        expect(mergedNotes).toContain('line2.5 - added by ai-conflict package');
      },
      180_000
    );
  });
});

