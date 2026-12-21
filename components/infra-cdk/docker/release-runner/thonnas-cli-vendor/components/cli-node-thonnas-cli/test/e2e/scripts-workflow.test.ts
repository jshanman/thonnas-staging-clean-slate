/**
 * E2E: Scripts Workflow
 */

import { spawnSync, execSync } from 'child_process';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';

const SKIP_E2E = process.env.RUN_E2E_TESTS !== 'true';
const describeE2E = SKIP_E2E ? describe.skip : describe;

const TEST_WORKSPACE_ROOT = path.join(os.tmpdir(), 'thonnas-scripts-workflow-e2e');
const TEST_NAME = 'scripts-workflow';
const TEST_WORKSPACE = path.join(TEST_WORKSPACE_ROOT, TEST_NAME);
const CLI_ENTRY = path.join(__dirname, '../../src/bin/thonnas.ts');
const TSCONFIG = path.join(__dirname, '../../tsconfig.json');
const TS_NODE_REGISTER = path.join(__dirname, '../../node_modules/ts-node/register');

interface CliResult {
  output: string;
  exitCode: number;
}

function runCLI(args: string[], options: { expectError?: boolean } = {}): CliResult {
  const result = spawnSync(
    'node',
    ['-r', TS_NODE_REGISTER, CLI_ENTRY, ...args],
    {
      cwd: TEST_WORKSPACE,
      env: {
        ...process.env,
        TS_NODE_PROJECT: TSCONFIG,
        FORCE_COLOR: '0',
      },
      encoding: 'utf-8',
    },
  );

  const exitCode = result.status ?? 0;
  const output = `${result.stdout}${result.stderr}`;

  if (exitCode !== 0 && !options.expectError) {
    throw new Error(`CLI exited with code ${exitCode}: ${output}`);
  }

  return { output, exitCode };
}

function initGitRepo(dir: string): void {
  execSync('git init', { cwd: dir, stdio: 'pipe' });
  execSync('git config user.email "test@thonnas.dev"', { cwd: dir, stdio: 'pipe' });
  execSync('git config user.name "Thonnas Test"', { cwd: dir, stdio: 'pipe' });
}

async function setScripts(scripts: Record<string, string>): Promise<void> {
  const pkgPath = path.join(TEST_WORKSPACE, 'thonnas-package.json');
  const pkg = await fs.readJson(pkgPath);
  pkg.scripts = scripts;
  await fs.writeJson(pkgPath, pkg, { spaces: 2 });
}

async function writeScriptFile(name: string, contents: string): Promise<string> {
  const scriptsDir = path.join(TEST_WORKSPACE, 'scripts');
  await fs.ensureDir(scriptsDir);
  const filePath = path.join(scriptsDir, `${name}.mjs`);
  await fs.writeFile(filePath, contents);
  return `node scripts/${name}.mjs`;
}

describeE2E('E2E: Scripts Workflow', () => {
  beforeEach(async () => {
    await fs.remove(TEST_WORKSPACE);
    await fs.ensureDir(TEST_WORKSPACE);
    initGitRepo(TEST_WORKSPACE);
    runCLI(['init', '--minimal']);
    await fs.ensureDir(path.join(TEST_WORKSPACE, 'scripts'));
  });

  afterEach(() => {
    // Preserve workspace for debugging
    // eslint-disable-next-line no-console
    console.log(`\n📁 Test workspace preserved: ${TEST_WORKSPACE}`);
    // eslint-disable-next-line no-console
    console.log(`   Clean up: rm -rf components/cli-node-thonnas-cli/test-workspace/${TEST_NAME}`);
    // eslint-disable-next-line no-console
    console.log('   Clean all: rm -rf components/cli-node-thonnas-cli/test-workspace/\n');
  });

  it(
    'should execute scripts after init',
    async () => {
      const testScript = await writeScriptFile('test', 'console.log("Running tests");\n');
      await setScripts({ test: testScript });

      const { output } = runCLI(['run', 'test']);
      expect(output).toContain('Running tests');
    },
    60000,
  );

  it(
    'should run start script via run command',
    async () => {
      const startScript = await writeScriptFile('start', 'console.log("Starting app");\n');
      await setScripts({ start: startScript });

      // "thonnas start" is the workspace command; use "run start" for project script
      const { output } = runCLI(['run', 'start']);
      expect(output).toContain('Starting app');
    },
    60000,
  );

  it(
    'should use script alias "test"',
    async () => {
      const script = await writeScriptFile('test-alias', 'console.log("Alias test run");\n');
      await setScripts({ test: script });

      const { output } = runCLI(['test']);
      expect(output).toContain('Alias test run');
    },
    60000,
  );

  it(
    'should run build script via run command',
    async () => {
      const script = await writeScriptFile('build', 'console.log("Building project");\n');
      await setScripts({ build: script });

      // "thonnas build" is the workspace orchestration command; use "run build" for project script
      const { output } = runCLI(['run', 'build']);
      expect(output).toContain('Building project');
    },
    60000,
  );

  it(
    'should execute complex multi-command script',
    async () => {
      const script = await writeScriptFile(
        'test-all',
        'console.log("Test 1");\nconsole.log("Test 2");\nconsole.log("Test 3");\n',
      );
      await setScripts({ 'test:all': script });

      const { output } = runCLI(['run', 'test:all']);
      expect(output).toContain('Test 1');
      expect(output).toContain('Test 2');
      expect(output).toContain('Test 3');
    },
    60000,
  );

  it(
    'should handle script that changes directory',
    async () => {
      const subdir = path.join(TEST_WORKSPACE, 'subdir');
      await fs.ensureDir(subdir);
      await fs.writeFile(path.join(subdir, 'file.txt'), 'test content');

      const script = await writeScriptFile(
        'readfile',
        `
import { readFileSync } from 'fs';
import { chdir } from 'process';
chdir('subdir');
console.log(readFileSync('file.txt', 'utf8'));
`,
      );

      await setScripts({ readfile: script });

      const { output } = runCLI(['run', 'readfile']);
      expect(output).toContain('test content');
    },
    60000,
  );
});



