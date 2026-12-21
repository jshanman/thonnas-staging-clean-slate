/**
 * List Command Integration Tests
 *
 * Tests the top-level thonnas list command:
 * - Empty project returns { components: [], modules: [], libs: [] }
 * - Project with components, modules, and libs returns combined JSON with versions
 */

import { ListCommand } from '../../src/commands/list';
import * as fs from 'fs-extra';
import * as path from 'path';
import { TestWorkspace } from '../helpers/test-workspace';

describe('List Command Integration', () => {
  let workspace: TestWorkspace;
  let testDir: string;

  beforeEach(async () => {
    workspace = await TestWorkspace.create({ withGit: true });
    testDir = workspace.path;
  });

  afterEach(async () => {
    await workspace.cleanup();
  });

  describe('Empty Project', () => {
    it('should return empty components, modules, and libs as JSON', async () => {
      const command = new ListCommand({ quiet: true });
      const logSpy = jest.spyOn(console, 'log').mockImplementation();

      await command.execute();

      expect(logSpy).toHaveBeenCalled();
      const jsonCall = logSpy.mock.calls.find((c) => {
        try {
          const p = JSON.parse(String(c[0]));
          return Array.isArray(p.components) && Array.isArray(p.modules) && Array.isArray(p.libs);
        } catch {
          return false;
        }
      });
      expect(jsonCall).toBeDefined();
      const parsed = JSON.parse(String(jsonCall![0]));
      expect(parsed.components).toEqual([]);
      expect(parsed.modules).toEqual([]);
      expect(parsed.libs).toEqual([]);

      logSpy.mockRestore();
    });
  });

  describe('Project with Components and Modules', () => {
    beforeEach(async () => {
      await fs.ensureDir(path.join(testDir, 'components', 'api-nest'));
      await fs.writeJson(
        path.join(testDir, 'components', 'api-nest', 'thonnas-package.json'),
        {
          name: '@thonnas/api-nest',
          version: '1.2.0',
          thonnas: {
            package_type: 'component',
            component_type: 'api',
            implements_strategies: ['api.rest'],
          },
        }
      );

      await fs.ensureDir(path.join(testDir, 'components', 'api-nest', 'src', 'modules', 'tm-user'));
      await fs.writeJson(
        path.join(testDir, 'components', 'api-nest', 'src', 'modules', 'tm-user', 'thonnas-package.json'),
        {
          name: '@thonnas/tm-user',
          version: '2.0.0',
          thonnas: {
            package_type: 'module',
            component_type: 'api',
            use_cases: [{ name: 'User', version: '1.0.0', uuid: 'uc-11111111-1111-1111-1111-111111111111', actions: [] }],
            implements_strategies: ['auth.jwt'],
          },
        }
      );

      await fs.ensureDir(path.join(testDir, '.thonnas', 'libs', 'sdk-thonnas'));
      await fs.writeJson(
        path.join(testDir, '.thonnas', 'libs', 'sdk-thonnas', 'thonnas-package.json'),
        {
          name: '@thonnas/sdk-thonnas',
          version: '3.1.0',
          thonnas: {
            package_type: 'lib',
            key: 'sdk-thonnas',
            lib_type: 'sdk',
          },
        }
      );
    });

    it('should return components, modules, and libs with versions in JSON', async () => {
      const command = new ListCommand({ quiet: true });
      const logSpy = jest.spyOn(console, 'log').mockImplementation();

      await command.execute();

      const jsonCall = logSpy.mock.calls.find((c) => {
        try {
          const p = JSON.parse(String(c[0]));
          return Array.isArray(p.components) && Array.isArray(p.modules) && Array.isArray(p.libs);
        } catch {
          return false;
        }
      });
      expect(jsonCall).toBeDefined();
      const parsed = JSON.parse(String(jsonCall![0]));
      expect(parsed.components).toHaveLength(1);
      expect(parsed.components[0].name).toBe('@thonnas/api-nest');
      expect(parsed.components[0].version).toBe('1.2.0');
      expect(parsed.components[0].componentType).toBe('api');

      expect(parsed.modules).toHaveLength(1);
      expect(parsed.modules[0].name).toBe('@thonnas/tm-user');
      expect(parsed.modules[0].version).toBe('2.0.0');
      expect(parsed.modules[0].component).toBeDefined();

      expect(parsed.libs).toHaveLength(1);
      expect(parsed.libs[0].name).toBe('@thonnas/sdk-thonnas');
      expect(parsed.libs[0].version).toBe('3.1.0');
      expect(parsed.libs[0].key).toBe('sdk-thonnas');
      expect(parsed.libs[0].libType).toBe('sdk');

      logSpy.mockRestore();
    });
  });
});

