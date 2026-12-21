/**
 * thonnas run — default discovery includes libs; --lib / --component targeting
 */

import { EventEmitter } from 'events';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { spawn } from 'child_process';
import { RunCommand } from '../run';

jest.mock('../../lib/logger');
jest.mock('child_process', () => {
  const { EventEmitter: EE } = require('events');
  return {
    spawn: jest.fn(() => {
      const child = new EE();
      setImmediate(() => child.emit('exit', 0));
      return child;
    }),
  };
});

const mockSpawn = spawn as jest.MockedFunction<typeof spawn>;

const writeJson = async (filePath: string, data: unknown) => {
  await fs.mkdirp(path.dirname(filePath));
  await fs.writeJson(filePath, data, { spaces: 2 });
};

const setupRunProject = async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-run-lib-'));
  const libDir = path.join(root, '.thonnas', 'libs', 'fake-lib');
  const componentDir = path.join(root, 'components', 'api-nest');
  await writeJson(path.join(libDir, 'thonnas-package.json'), {
    name: '@thonnas/fake-lib',
    version: '0.0.1',
    scripts: { test: 'echo lib-test' },
    thonnas: {
      package_type: 'lib',
      key: 'fake-lib',
      lib_type: 'sdk',
    },
  });
  await writeJson(path.join(componentDir, 'thonnas-package.json'), {
    name: '@thonnas/api-nest',
    version: '0.0.1',
    scripts: { test: 'echo component-test' },
    thonnas: {
      package_type: 'component',
      key: 'api-nest',
      component_type: 'api',
    },
  });
  return { root, libDir, componentDir };
};

describe('RunCommand lib discovery', () => {
  let root: string | null = null;
  let originalCwd: string;

  beforeEach(() => {
    originalCwd = process.cwd();
    mockSpawn.mockClear();
    mockSpawn.mockImplementation(() => {
      const child = new EventEmitter();
      setImmediate(() => child.emit('exit', 0));
      return child as ReturnType<typeof spawn>;
    });
  });

  afterEach(async () => {
    process.chdir(originalCwd);
    if (root) {
      await fs.remove(root);
      root = null;
    }
  });

  const spawnCwds = (): string[] =>
    mockSpawn.mock.calls.map((call) => path.resolve(String((call[2] as { cwd?: string })?.cwd)));

  it('runs a lib scripts entry by default before the component', async () => {
    const project = await setupRunProject();
    root = project.root;
    process.chdir(project.root);
    await new RunCommand({ force: true }).execute('test');
    expect(spawnCwds()).toEqual([
      path.resolve(project.libDir),
      path.resolve(project.componentDir),
    ]);
  });

  it('runs scripts under the checkout local instance (FEAT-016)', async () => {
    const project = await setupRunProject();
    root = project.root;
    process.chdir(project.root);
    await new RunCommand({ force: true }).execute('test', [], { component: 'api-nest' });
    const env = (mockSpawn.mock.calls[0][2] as { env?: NodeJS.ProcessEnv }).env;
    expect(env?.THONNAS_INSTANCE).toBeTruthy();
    expect(env?.THONNAS_INSTANCE_PRIMARY).toBe('true');
  });

  it('limits execution to one lib with --lib', async () => {
    const project = await setupRunProject();
    root = project.root;
    process.chdir(project.root);
    await new RunCommand({ force: true }).execute('test', [], { lib: 'fake-lib' });
    expect(spawnCwds()).toEqual([path.resolve(project.libDir)]);
  });

  it('does not run the lib when --component is set', async () => {
    const project = await setupRunProject();
    root = project.root;
    process.chdir(project.root);
    await new RunCommand({ force: true }).execute('test', [], { component: 'api-nest' });
    expect(spawnCwds()).toEqual([path.resolve(project.componentDir)]);
  });

  it('errors when --lib is combined with --component', async () => {
    const project = await setupRunProject();
    root = project.root;
    process.chdir(project.root);
    await expect(
      new RunCommand({ force: true }).execute('test', [], { lib: 'fake-lib', component: 'api-nest' }),
    ).rejects.toThrow('--lib cannot be combined with --component or --module');
    expect(mockSpawn).not.toHaveBeenCalled();
  });
});

