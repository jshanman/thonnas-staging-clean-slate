/**
 * Discover command integration tests.
 * Covers thonnas discover <filename>, --json, and --with-validation (AC-2.1, AC-2.2, AC-2.4).
 */

import { DiscoverCommand } from '../../src/commands/discover';
import * as fs from 'fs-extra';
import * as path from 'path';
import { TestWorkspace } from '../helpers/test-workspace';

describe('Discover Command Integration', () => {
  let workspace: TestWorkspace;
  let testDir: string;

  beforeEach(async () => {
    workspace = await TestWorkspace.create({ withGit: true });
    testDir = workspace.path;
  });

  afterEach(async () => {
    await workspace.cleanup();
  });

  async function createComponentWithFile(
    componentName: string,
    filename: string,
    content?: object | string,
  ): Promise<string> {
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
    if (content !== undefined) {
      if (typeof content === 'string') {
        await fs.writeFile(filePath, content, 'utf-8');
      } else {
        await fs.writeJson(filePath, content);
      }
    } else {
      await fs.writeFile(filePath, '{}', 'utf-8');
    }
    return filePath;
  }

  async function createLibWithFile(
    libKey: string,
    filename: string,
    content?: object | string,
  ): Promise<string> {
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
    if (content !== undefined) {
      if (typeof content === 'string') {
        await fs.writeFile(filePath, content, 'utf-8');
      } else {
        await fs.writeJson(filePath, content);
      }
    } else {
      await fs.writeFile(filePath, '{}', 'utf-8');
    }
    return filePath;
  }

  describe('discover thonnas-ai.json', () => {
    it('lists paths where file exists (text output)', async () => {
      await fs.ensureDir(path.join(testDir, 'components'));
      const writtenPath = await createComponentWithFile('api-nest', 'thonnas-ai.json', {});

      const logSpy = jest.spyOn(console, 'log').mockImplementation();
      const cmd = new DiscoverCommand(
        { projectRoot: testDir },
        'thonnas-ai.json',
      );
      await cmd.execute();

      expect(logSpy).toHaveBeenCalled();
      const output = logSpy.mock.calls.map((c) => c.join(' ')).join('\n');
      const normalizedOutput = output.trim().replace(/\\/g, '/');
      const normalizedExpected = path.resolve(writtenPath).replace(/\\/g, '/');
      expect(normalizedOutput).toContain(normalizedExpected);
      logSpy.mockRestore();
    });

    it('outputs JSON array with path and component when --json', async () => {
      await fs.ensureDir(path.join(testDir, 'components'));
      await createComponentWithFile('api-nest', 'thonnas-ai.json', {});

      const logSpy = jest.spyOn(console, 'log').mockImplementation();
      const cmd = new DiscoverCommand(
        { projectRoot: testDir, json: true },
        'thonnas-ai.json',
      );
      await cmd.execute();

      expect(logSpy).toHaveBeenCalled();
      const out = logSpy.mock.calls[0][0];
      const parsed = JSON.parse(out);
      expect(Array.isArray(parsed)).toBe(true);
      expect(parsed.length).toBeGreaterThanOrEqual(1);
      expect(parsed[0]).toHaveProperty('path');
      expect(parsed[0]).toHaveProperty('component', '@thonnas/api-nest');
      logSpy.mockRestore();
    });

    it('includes valid flag when --with-validation', async () => {
      await fs.ensureDir(path.join(testDir, 'components'));
      await createComponentWithFile('api-nest', 'thonnas-ai.json', {
        use_cases: {
          my_uc: { description: 'Test', ideal_model_strategy: ['ai.test'] },
        },
      });

      const logSpy = jest.spyOn(console, 'log').mockImplementation();
      const cmd = new DiscoverCommand(
        { projectRoot: testDir, json: true },
        'thonnas-ai.json',
        { withValidation: true },
      );
      await cmd.execute();

      expect(logSpy).toHaveBeenCalled();
      const parsed = JSON.parse(logSpy.mock.calls[0][0]);
      expect(parsed[0]).toHaveProperty('valid', true);
      logSpy.mockRestore();
    });

    it('returns exit 0 when listing completes even if some files invalid (--with-validation)', async () => {
      await fs.ensureDir(path.join(testDir, 'components'));
      await createComponentWithFile('api-nest', 'thonnas-ai.json', {}); // valid
      await createComponentWithFile('web-angular', 'thonnas-ai.json', '{ "invalid": true }'); // invalid json or schema

      const logSpy = jest.spyOn(console, 'log').mockImplementation();
      const prevExit = process.exitCode;
      process.exitCode = 0;
      const cmd = new DiscoverCommand(
        { projectRoot: testDir, json: true },
        'thonnas-ai.json',
        { withValidation: true },
      );
      try {
        await cmd.execute();
        expect(process.exitCode).not.toBe(1);
      } finally {
        process.exitCode = prevExit;
      }
      const parsed = JSON.parse(logSpy.mock.calls[0][0]);
      expect(parsed.length).toBe(2);
      const validCount = parsed.filter((p: { valid: boolean }) => p.valid === true).length;
      const invalidCount = parsed.filter((p: { valid: boolean }) => p.valid === false).length;
      expect(validCount + invalidCount).toBe(2);
      logSpy.mockRestore();
    });

    it('excludes libs by default and includes them when --type lib is requested', async () => {
      await fs.ensureDir(path.join(testDir, 'components'));
      const componentPath = await createComponentWithFile('api-nest', 'thonnas-ai.json', {});
      const libPath = await createLibWithFile('sdk-thonnas', 'thonnas-ai.json', {});

      const logSpy = jest.spyOn(console, 'log').mockImplementation();
      const defaultCmd = new DiscoverCommand(
        { projectRoot: testDir, json: true },
        'thonnas-ai.json',
      );
      await defaultCmd.execute();
      const defaultOutput = JSON.parse(logSpy.mock.calls[0][0]);
      expect(defaultOutput.map((entry: { path: string }) => entry.path)).toContain(path.resolve(componentPath));
      expect(defaultOutput.map((entry: { path: string }) => entry.path)).not.toContain(path.resolve(libPath));

      logSpy.mockClear();
      const libCmd = new DiscoverCommand(
        { projectRoot: testDir, json: true },
        'thonnas-ai.json',
        { packageTypes: ['lib'] },
      );
      await libCmd.execute();
      const libOutput = JSON.parse(logSpy.mock.calls[0][0]);
      expect(libOutput).toEqual([
        {
          path: path.resolve(libPath),
          lib: '@thonnas/sdk-thonnas',
        },
      ]);
      logSpy.mockRestore();
    });
  });
});

