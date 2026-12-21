import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { handleGet } from '../handlers';
import * as envResolver from '../../resolution/env-resolver';

describe('handleGet', () => {
  let tmpDir: string | null = null;
  let resolveRequiredEnvSpy: ReturnType<typeof jest.spyOn>;

  beforeEach(() => {
    resolveRequiredEnvSpy = jest.spyOn(envResolver, 'resolveRequiredEnv');
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
      tmpDir = null;
    }
  });

  const withProjectRoot = async (): Promise<string> => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'handle-get-'));
    await fs.writeFile(
      path.join(tmpDir!, 'thonnas-package.json'),
      JSON.stringify({ name: 'test-project', version: '1.0.0' }, null, 2),
    );
    return tmpDir!;
  };

  describe('with --var (single env var)', () => {
    it('calls resolveRequiredEnv with single var and returns resolved value', async () => {
      const projectRoot = await withProjectRoot();
      resolveRequiredEnvSpy.mockResolvedValue({
        resolved: new Map([['MY_VAR', 'my-value']]),
        missing: [],
        warnings: [],
      });

      const result = await handleGet({
        projectRoot,
        env: 'development',
        var: 'MY_VAR',
      });

      expect(resolveRequiredEnvSpy).toHaveBeenCalledTimes(1);
      expect(resolveRequiredEnvSpy).toHaveBeenCalledWith(
        ['MY_VAR'],
        'development',
        expect.stringContaining(path.basename(projectRoot)),
      );
      expect(result).toEqual({
        success: true,
        resolved: { MY_VAR: 'my-value' },
        missing: [],
        warnings: [],
      });
    });

    it('returns success false and missing when resolveRequiredEnv reports missing', async () => {
      const projectRoot = await withProjectRoot();
      resolveRequiredEnvSpy.mockResolvedValue({
        resolved: new Map(),
        missing: ['MISSING_VAR'],
        warnings: ['Variable "MISSING_VAR" not found'],
      });

      const result = await handleGet({
        projectRoot,
        env: 'beta',
        var: 'MISSING_VAR',
      });

      expect(result.success).toBe(false);
      expect(result.resolved).toEqual({});
      expect(result.missing).toEqual(['MISSING_VAR']);
    });

    it('trims single var before resolving', async () => {
      const projectRoot = await withProjectRoot();
      resolveRequiredEnvSpy.mockResolvedValue({
        resolved: new Map([['TRIMMED', 'ok']]),
        missing: [],
        warnings: [],
      });

      await handleGet({ projectRoot, var: '  TRIMMED  ' });

    expect(resolveRequiredEnvSpy).toHaveBeenCalledWith(
      ['TRIMMED'],
      'development',
      expect.stringContaining(path.basename(projectRoot)),
    );
    });
  });

  describe('with --vars (multiple env vars)', () => {
    it('calls resolveRequiredEnv with vars array and returns JSON-shaped result', async () => {
      const projectRoot = await withProjectRoot();
      resolveRequiredEnvSpy.mockResolvedValue({
        resolved: new Map([
          ['A', '1'],
          ['B', '2'],
        ]),
        missing: [],
        warnings: [],
      });

      const result = await handleGet({
        projectRoot,
        env: 'development',
        vars: ['A', 'B'],
      });

      expect(resolveRequiredEnvSpy).toHaveBeenCalledWith(
        ['A', 'B'],
        'development',
        expect.stringContaining(path.basename(projectRoot)),
      );
      expect(result).toEqual({
        success: true,
        resolved: { A: '1', B: '2' },
        missing: [],
        warnings: [],
      });
    });

    it('returns missing list when some vars are unresolved', async () => {
      const projectRoot = await withProjectRoot();
      resolveRequiredEnvSpy.mockResolvedValue({
        resolved: new Map([['FOUND', 'yes']]),
        missing: ['NOT_FOUND'],
        warnings: [],
      });

      const result = await handleGet({
        projectRoot,
        vars: ['FOUND', 'NOT_FOUND'],
      });

      expect(result.success).toBe(false);
      expect(result.resolved).toEqual({ FOUND: 'yes' });
      expect(result.missing).toEqual(['NOT_FOUND']);
    });
  });

  describe('with no vars, no var, no key+component', () => {
    it('returns warnings and does not call resolveRequiredEnv', async () => {
      const projectRoot = await withProjectRoot();

      const result = await handleGet({
        projectRoot,
        env: 'development',
        vars: [],
      });

      expect(resolveRequiredEnvSpy).not.toHaveBeenCalled();
      expect(result).toEqual({
        success: true,
        resolved: {},
        missing: [],
        warnings: ['No variables specified. Use --vars <list>, --var <name>, or --key with --component.'],
      });
    });
  });

  describe('with --key and --component (config section)', () => {
    it('returns value from component thonnas-config.json and does not call resolveRequiredEnv', async () => {
      const projectRoot = await withProjectRoot();
      await fs.mkdir(path.join(projectRoot, 'components', 'cli-node-thonnas-cli'), { recursive: true });
      await fs.writeFile(
        path.join(projectRoot, 'components', 'cli-node-thonnas-cli', 'thonnas-config.json'),
        JSON.stringify({
          config: {
            default: { test: 'default' },
            development: { test: 'dev-value' },
          },
          imports: [],
          exports: [],
        }, null, 2),
      );

      const result = await handleGet({
        projectRoot,
        env: 'development',
        component: 'cli-node-thonnas-cli',
        key: 'test',
      });

      expect(resolveRequiredEnvSpy).not.toHaveBeenCalled();
      expect(result).toEqual({
        success: true,
        resolved: { test: 'dev-value' },
        missing: [],
        warnings: [],
      });
    });

    it('returns value from module thonnas-config.json when module is set', async () => {
      const projectRoot = await withProjectRoot();
      const componentDir = path.join(projectRoot, 'components', 'my-comp');
      const moduleDir = path.join(componentDir, 'src', 'modules', 'tm-foo');
      await fs.mkdir(moduleDir, { recursive: true });
      await fs.writeFile(
        path.join(componentDir, 'thonnas-package.json'),
        JSON.stringify({
          name: '@thonnas/my-comp',
          version: '1.0.0',
          thonnas: { key: 'my-comp', package_type: 'component', component_type: 'api', module_path: 'src/modules' },
        }, null, 2),
      );
      await fs.writeFile(
        path.join(moduleDir, 'thonnas-config.json'),
        JSON.stringify({
          config: { development: { bar: 'module-bar' } },
          imports: [],
          exports: [],
        }, null, 2),
      );

      const result = await handleGet({
        projectRoot,
        env: 'development',
        component: 'my-comp',
        key: 'bar',
        module: 'tm-foo',
      });

      expect(resolveRequiredEnvSpy).not.toHaveBeenCalled();
      expect(result.resolved).toEqual({ bar: 'module-bar' });
    });
  });
});

