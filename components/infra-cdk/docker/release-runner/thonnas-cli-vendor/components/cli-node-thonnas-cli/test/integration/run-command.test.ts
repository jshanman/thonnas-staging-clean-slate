/**
 * Integration tests for the run command
 */

import { spawnSync } from 'child_process';
import * as fs from 'fs-extra';
import * as path from 'path';
import { TestWorkspace } from '../helpers/test-workspace';

const CLI_ENTRY = path.join(__dirname, '../../src/bin/thonnas.ts');
const TS_NODE_REGISTER = path.join(__dirname, '../../node_modules/ts-node/register');

interface RunCliOptions {
  cwd: string;
  expectError?: boolean;
}

// @intent Execute CLI entry via ts-node to exercise command wiring
function runCLI(args: string[], options: RunCliOptions): { output: string; exitCode: number } {
  const tsconfig = path.join(__dirname, '../../tsconfig.json');
  const result = spawnSync(
    'node',
    ['-r', TS_NODE_REGISTER, CLI_ENTRY, ...args],
    {
      cwd: options.cwd,
      env: {
        ...process.env,
        TS_NODE_PROJECT: tsconfig,
        FORCE_COLOR: '0',
      },
      encoding: 'utf-8',
    },
  );

  const exitCode = result.status ?? 0;
  const combined = `${result.stdout}${result.stderr}`;

  if (exitCode !== 0 && !options.expectError) {
    throw new Error(`CLI exited with code ${exitCode}: ${combined}`);
  }

  return { output: combined, exitCode };
}

describe('Run Command', () => {
  let workspace: TestWorkspace;

  beforeEach(async () => {
    workspace = await TestWorkspace.create({ withGit: true });
    await bootstrapScripts(workspace.path);
  });

  afterEach(async () => {
    await workspace.cleanup();
  });

  it('lists scripts when no script name provided', async () => {
    const { output } = runCLI(['run'], { cwd: workspace.path });
    expect(output).toContain('Available scripts');
    expect(output).toContain('echo');
    expect(output).toContain('exit0');
  });

  it('lists scripts when --list flag is used', async () => {
    const { output } = runCLI(['run', '--list'], { cwd: workspace.path });
    expect(output).toContain('Available scripts');
    expect(output).toContain('withargs');
  });

  it('executes script successfully', async () => {
    const { output, exitCode } = runCLI(['run', 'echo'], { cwd: workspace.path });
    expect(exitCode).toBe(0);
    expect(output).toContain('Hello from script');
  });

  it('exits with non-zero code when script fails', () => {
    const { exitCode } = runCLI(['run', 'exit1'], {
      cwd: workspace.path,
      expectError: true,
    });
    expect(exitCode).toBe(1);
  });

  it('passes arguments to script using -- separator', () => {
    const { output } = runCLI(['run', 'withargs', '--', 'arg1', 'arg2'], { cwd: workspace.path });
    expect(output).toContain('arg1');
    expect(output).toContain('arg2');
  });

  it('sets THONNAS_PROJECT_ROOT, THONNAS_PROJECT_NAME, and THONNAS_CLI_VERSION env vars', () => {
    const { output } = runCLI(['run', 'printenv'], { cwd: workspace.path });
    expect(output).toContain(workspace.path);
    expect(output).toContain('test-project');
    expect(output).toMatch(/\d+\.\d+\.\d+/);
  });

  it('runs start script via run command', () => {
    // "thonnas start" is the workspace command (start.{env}.sh per component); use "run start" for project script
    const { output } = runCLI(['run', 'start'], { cwd: workspace.path });
    expect(output).toContain('Starting app');
  });

  it('executes scripts from project root directory', () => {
    const { output } = runCLI(['run', 'pwd'], { cwd: workspace.path });
    // Normalize so /var vs /private/var (macOS symlink) compare equal
    const norm = (p: string) => path.resolve(p).replace(/^\/private/, '');
    expect(norm(output.trim())).toBe(norm(workspace.path));
  });

  it('warns when script name is not defined in any discovered package', () => {
    const { output, exitCode } = runCLI(['run', 'missing'], {
      cwd: workspace.path,
    });
    expect(exitCode).toBe(0);
    expect(output).toContain('No script named "missing" was found');
    expect(output).toContain('thonnas run --list');
  });

  it('warns when scripts section missing', async () => {
    const pkgPath = path.join(workspace.path, 'thonnas-package.json');
    const pkg = await fs.readJson(pkgPath);
    delete pkg.scripts;
    await fs.writeJson(pkgPath, pkg, { spaces: 2 });

    const { output } = runCLI(['run'], { cwd: workspace.path });
    expect(output).toContain('No scripts defined');
  });
});

describe('Run Command (--component, --module)', () => {
  let workspace: TestWorkspace;

  beforeEach(async () => {
    workspace = await TestWorkspace.create({ withGit: true });
    await bootstrapMonorepoForRun(workspace.path);
  });

  afterEach(async () => {
    await workspace.cleanup();
  });

  it('errors when --module is used without --component', () => {
    const { output, exitCode } = runCLI(['run', 'test', '--module', 'tm-foo'], {
      cwd: workspace.path,
      expectError: true,
    });
    expect(exitCode).toBe(1);
    expect(output).toContain('--module requires --component');
  });

  it('runs script from a component with --component', async () => {
    const { output, exitCode } = runCLI(['run', 'test', '--component', 'mycomp'], {
      cwd: workspace.path,
    });
    expect(exitCode).toBe(0);
    expect(output).toContain('test from mycomp');
  });

  it('runs script from a module with --component and --module', async () => {
    const { output, exitCode } = runCLI(
      ['run', 'test', '--component', 'api-nest', '--module', 'tm-foo'],
      { cwd: workspace.path },
    );
    expect(exitCode).toBe(0);
    expect(output).toContain('test from tm-foo');
  });

  it('default scope runs script in root and each component/module that defines it', async () => {
    const { output, exitCode } = runCLI(['run', 'test'], { cwd: workspace.path });
    expect(exitCode).toBe(0);
    expect(output).toContain('test from root');
    expect(output).toContain('test from mycomp');
    expect(output).toContain('test from tm-foo');
  });

  it('--list shows scripts from root and discovered packages', async () => {
    const { output } = runCLI(['run', '--list'], { cwd: workspace.path });
    expect(output).toContain('root');
    expect(output).toContain('mycomp');
    expect(output).toContain('test');
  });

  it('errors when --component name not found', () => {
    const { output, exitCode } = runCLI(['run', 'test', '--component', 'nonexistent'], {
      cwd: workspace.path,
      expectError: true,
    });
    expect(exitCode).toBe(1);
    expect(output).toContain('Component "nonexistent" not found');
  });

  it('errors when script is missing in scoped --component package', () => {
    const { output, exitCode } = runCLI(['run', 'missing', '--component', 'mycomp'], {
      cwd: workspace.path,
      expectError: true,
    });
    expect(exitCode).toBe(1);
    expect(output).toContain('Script "missing" not found');
    expect(output).toContain('Available scripts');
  });
});

async function bootstrapScripts(projectRoot: string): Promise<void> {
  const scriptsDir = path.join(projectRoot, 'scripts');
  await fs.ensureDir(scriptsDir);

  await fs.writeFile(
    path.join(scriptsDir, 'echo.mjs'),
    'console.log("Hello from script");\n',
  );

  await fs.writeFile(
    path.join(scriptsDir, 'exit0.mjs'),
    'process.exit(0);\n',
  );

  await fs.writeFile(
    path.join(scriptsDir, 'exit1.mjs'),
    'process.exit(1);\n',
  );

  await fs.writeFile(
    path.join(scriptsDir, 'withargs.mjs'),
    'console.log(process.argv.slice(2).join(" "));\n',
  );

  await fs.writeFile(
    path.join(scriptsDir, 'printenv.mjs'),
    [
      'console.log(process.env.THONNAS_PROJECT_ROOT);',
      'console.log(process.env.THONNAS_PROJECT_NAME);',
      'console.log(process.env.THONNAS_CLI_VERSION);',
      '',
    ].join('\n'),
  );

  await fs.writeFile(
    path.join(scriptsDir, 'start.mjs'),
    'console.log("Starting app");\n',
  );

  await fs.writeFile(
    path.join(scriptsDir, 'pwd.mjs'),
    'console.log(process.cwd());\n',
  );

  await fs.writeJson(
    path.join(projectRoot, 'thonnas-package.json'),
    {
      name: 'test-project',
      version: '1.0.0',
      thonnas: { dependencies: [] },
      scripts: {
        echo: 'node scripts/echo.mjs',
        exit0: 'node scripts/exit0.mjs',
        exit1: 'node scripts/exit1.mjs',
        withargs: 'node scripts/withargs.mjs',
        printenv: 'node scripts/printenv.mjs',
        start: 'node scripts/start.mjs',
        pwd: 'node scripts/pwd.mjs',
      },
    },
    { spaces: 2 },
  );
}

/** Bootstrap a monorepo layout for testing --component, --module and default discover-all scope. */
async function bootstrapMonorepoForRun(projectRoot: string): Promise<void> {
  await fs.ensureDir(path.join(projectRoot, '.thonnas'));
  const rootScripts = path.join(projectRoot, 'scripts');
  await fs.ensureDir(rootScripts);
  await fs.writeFile(path.join(rootScripts, 'test-root.mjs'), "console.log('test from root');\n", 'utf-8');
  await fs.writeJson(
    path.join(projectRoot, 'thonnas-package.json'),
    {
      name: 'run-test-root',
      version: '1.0.0',
      thonnas: { dependencies: [] },
      scripts: {
        test: 'node scripts/test-root.mjs',
      },
    },
    { spaces: 2 },
  );

  const mycompDir = path.join(projectRoot, 'components', 'mycomp');
  await fs.ensureDir(mycompDir);
  const mycompScripts = path.join(mycompDir, 'scripts');
  await fs.ensureDir(mycompScripts);
  await fs.writeFile(path.join(mycompScripts, 'test.mjs'), "console.log('test from mycomp');\n", 'utf-8');
  // Component package names must pass PackageParser (e.g. @scope/name) so discovery includes them
  await fs.writeJson(
    path.join(mycompDir, 'thonnas-package.json'),
    {
      name: '@test/mycomp',
      version: '1.0.0',
      thonnas: {
        package_type: 'component',
        key: 'mycomp',
        component_type: 'api',
        language: 'typescript',
      },
      scripts: {
        test: 'node scripts/test.mjs',
      },
    },
    { spaces: 2 },
  );

  const apiNestDir = path.join(projectRoot, 'components', 'api-nest');
  await fs.ensureDir(apiNestDir);
  const tmFooDir = path.join(apiNestDir, 'src', 'modules', 'tm-foo');
  await fs.ensureDir(tmFooDir);
  await fs.writeFile(path.join(tmFooDir, 'test.mjs'), "console.log('test from tm-foo');\n", 'utf-8');
  await fs.writeJson(
    path.join(apiNestDir, 'thonnas-package.json'),
    {
      name: '@test/api-nest',
      version: '1.0.0',
      thonnas: {
        package_type: 'component',
        key: 'api-nest',
        component_type: 'api',
        module_path: 'src/modules',
        language: 'typescript',
      },
      scripts: {},
    },
    { spaces: 2 },
  );
  await fs.writeJson(
    path.join(tmFooDir, 'thonnas-package.json'),
    {
      name: 'tm-foo',
      version: '1.0.0',
      thonnas: { package_type: 'module' },
      scripts: {
        test: 'node test.mjs',
      },
    },
    { spaces: 2 },
  );
}



