/**
 * Integration tests for discover cache: cache hit, --reset-cache, clear on install (AC-3.2, AC-3.3, AC-3.4).
 * Path assertions use normalization per L-1 for cross-platform.
 */

import { DiscoverCommand } from '../../src/commands/discover';
import { clearDiscoverCache } from '../../src/lib/discover-cache';
import * as fs from 'fs-extra';
import * as path from 'path';
import { TestWorkspace } from '../helpers/test-workspace';

function normalize(p: string): string {
  return p.replace(/\\/g, '/');
}

describe('Discover cache integration', () => {
  let workspace: TestWorkspace;
  let testDir: string;

  beforeEach(async () => {
    workspace = await TestWorkspace.create({ withGit: true });
    testDir = workspace.path;
  });

  afterEach(async () => {
    await workspace.cleanup();
  });

  async function createComponentWithFile(componentName: string, filename: string): Promise<string> {
    const compDir = path.join(testDir, 'components', componentName);
    await fs.ensureDir(compDir);
    await fs.writeJson(path.join(compDir, 'thonnas-package.json'), {
      name: `@thonnas/${componentName}`,
      version: '1.0.0',
      thonnas: {
        package_type: 'component',
        component_type: 'api',
        module_path: 'src/modules',
      },
    });
    const filePath = path.join(compDir, filename);
    await fs.writeFile(filePath, '{}', 'utf-8');
    return filePath;
  }

  async function createLibWithFile(libKey: string, filename: string): Promise<string> {
    const libDir = path.join(testDir, '.thonnas', 'libs', libKey);
    await fs.ensureDir(libDir);
    await fs.writeJson(path.join(libDir, 'thonnas-package.json'), {
      name: `@thonnas/${libKey}`,
      version: '1.0.0',
      thonnas: {
        package_type: 'lib',
        key: libKey,
        lib_type: 'sdk',
      },
    });
    const filePath = path.join(libDir, filename);
    await fs.writeFile(filePath, '{}', 'utf-8');
    return filePath;
  }

  it('second discover returns cached result (cache hit)', async () => {
    await fs.ensureDir(path.join(testDir, 'components'));
    const writtenPath = await createComponentWithFile('api-nest', 'thonnas-ai.json');

    const logSpy = jest.spyOn(console, 'log').mockImplementation();
    const cmd1 = new DiscoverCommand({ projectRoot: testDir }, 'thonnas-ai.json');
    await cmd1.execute();
    const output1 = logSpy.mock.calls.map((c) => c.join(' ')).join('\n');
    logSpy.mockClear();

    const cmd2 = new DiscoverCommand({ projectRoot: testDir }, 'thonnas-ai.json');
    await cmd2.execute();
    const output2 = logSpy.mock.calls.map((c) => c.join(' ')).join('\n');
    logSpy.mockRestore();

    const normalizedOut1 = output1.trim().replace(/\\/g, '/');
    const normalizedOut2 = output2.trim().replace(/\\/g, '/');
    const normalizedExpected = path.resolve(writtenPath).replace(/\\/g, '/');
    expect(normalizedOut1).toContain(normalizedExpected);
    expect(normalizedOut2).toContain(normalizedExpected);
  });

  it('--reset-cache forces fresh discovery', async () => {
    await fs.ensureDir(path.join(testDir, 'components'));
    await createComponentWithFile('api-nest', 'thonnas-ai.json');

    const logSpy = jest.spyOn(console, 'log').mockImplementation();
    const cmd = new DiscoverCommand(
      { projectRoot: testDir },
      'thonnas-ai.json',
      { resetCache: true },
    );
    await cmd.execute();
    expect(logSpy).toHaveBeenCalled();
    const output = logSpy.mock.calls.map((c) => c.join(' ')).join('\n');
    logSpy.mockRestore();
    expect(output.trim().length).toBeGreaterThan(0);
    expect(normalize(output)).toContain('thonnas-ai');
  });

  it('after clearDiscoverCache next discover is cold (no stale cache)', async () => {
    await fs.ensureDir(path.join(testDir, 'components'));
    const writtenPath = await createComponentWithFile('web-angular', 'thonnas-ai.json');

    const logSpy = jest.spyOn(console, 'log').mockImplementation();
    const cmd1 = new DiscoverCommand({ projectRoot: testDir }, 'thonnas-ai.json');
    await cmd1.execute();
    logSpy.mockClear();

    await clearDiscoverCache(testDir);

    const cmd2 = new DiscoverCommand({ projectRoot: testDir }, 'thonnas-ai.json');
    await cmd2.execute();
    const output2 = logSpy.mock.calls.map((c) => c.join(' ')).join('\n');
    logSpy.mockRestore();

    const normalizedOut2 = output2.trim().replace(/\\/g, '/');
    const normalizedExpected = path.resolve(writtenPath).replace(/\\/g, '/');
    expect(normalizedOut2).toContain(normalizedExpected);
  });

  it('uses separate cache entries for package type filters', async () => {
    await fs.ensureDir(path.join(testDir, 'components'));
    await createComponentWithFile('api-nest', 'thonnas-ai.json');
    const libPath = await createLibWithFile('sdk-thonnas', 'thonnas-ai.json');

    const logSpy = jest.spyOn(console, 'log').mockImplementation();
    const defaultCmd = new DiscoverCommand({ projectRoot: testDir }, 'thonnas-ai.json');
    await defaultCmd.execute();
    logSpy.mockClear();

    const libCmd = new DiscoverCommand(
      { projectRoot: testDir },
      'thonnas-ai.json',
      { packageTypes: ['lib'] },
    );
    await libCmd.execute();
    const libOutput = logSpy.mock.calls.map((c) => c.join(' ')).join('\n');
    logSpy.mockRestore();

    expect(normalize(libOutput)).toContain(normalize(path.resolve(libPath)));
  });
});

