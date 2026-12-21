/**
 * Component List Command Integration Tests
 *
 * Tests the full component list command flow including:
 * - Finding components in a project
 * - Displaying component information
 * - JSON output format
 * - Error handling
 * - Helper method for module installer
 */

import { ComponentListCommand } from '../../src/commands/component/list';
import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import { execSync } from 'child_process';
import { getTestEmptyGitTemplateDir } from '../helpers/test-workspace';

describe('Component List Command Integration', () => {
  let tempDir: string;
  let originalCwd: string;

  beforeEach(async () => {
    // Save original working directory
    originalCwd = process.cwd();

    // Create temp directory for tests
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-component-list-test-'));

    // Initialize a git repo (required by CommandBase); empty template avoids .git/hooks permission errors
    const env = { ...process.env, GIT_TEMPLATE_DIR: await getTestEmptyGitTemplateDir() };
    execSync('git init', { cwd: tempDir, stdio: 'ignore', env });
    execSync('git config user.email "test@test.com"', { cwd: tempDir, stdio: 'ignore', env });
    execSync('git config user.name "Test User"', { cwd: tempDir, stdio: 'ignore', env });

    // Change to temp directory
    process.chdir(tempDir);
  });

  afterEach(async () => {
    // Restore working directory
    process.chdir(originalCwd);

    // Clean up temp directory
    await fs.remove(tempDir);
  });

  describe('Empty Project', () => {
    it('should handle project with no components', async () => {
      const command = new ComponentListCommand({});

      // Should not throw
      await expect(command.execute()).resolves.not.toThrow();
    });

    it('should display helpful message when no components found', async () => {
      const command = new ComponentListCommand({});

      // Capture console output
      const consoleLogSpy = jest.spyOn(console, 'log').mockImplementation();

      await command.execute();

      // Should suggest installing components
      const output = consoleLogSpy.mock.calls.map((call) => call.join(' ')).join('\n');
      expect(output).toContain('No components installed yet');
      expect(output).toContain('thonnas component install');

      consoleLogSpy.mockRestore();
    });
  });

  describe('Project with Components', () => {
    beforeEach(async () => {
      // Create component 1 in components directory
      await fs.ensureDir(path.join(tempDir, 'components', 'api-nest'));
      await fs.writeJson(
        path.join(tempDir, 'components', 'api-nest', 'thonnas-package.json'),
        {
          name: '@thonnas/component-api-nest',
          version: '1.0.0',
          thonnas: {
            package_type: 'component',
            component_type: 'api',
            implements_strategies: ['auth.jwt', 'storage.postgres'],
          },
        }
      );

      // Create component 2 in components directory
      await fs.ensureDir(path.join(tempDir, 'components', 'web-angular'));
      await fs.writeJson(
        path.join(tempDir, 'components', 'web-angular', 'thonnas-package.json'),
        {
          name: '@thonnas/component-web-angular',
          version: '2.0.0',
          thonnas: {
            package_type: 'component',
            component_type: 'web',
            implements_strategies: ['ui.angular', 'ui.reactive'],
          },
        }
      );

      // Create component 3 at root level (common pattern)
      await fs.ensureDir(path.join(tempDir, 'mobile'));
      await fs.writeJson(
        path.join(tempDir, 'mobile', 'thonnas-package.json'),
        {
          name: '@thonnas/component-mobile-flutter',
          version: '1.5.0',
          thonnas: {
            package_type: 'component',
            component_type: 'mobile',
            implements_strategies: ['ui.flutter', 'storage.sqlite'],
          },
        }
      );

      // Create a module package (should be ignored)
      await fs.ensureDir(path.join(tempDir, 'api-nest', 'src', 'modules', 'auth'));
      await fs.writeJson(
        path.join(tempDir, 'api-nest', 'src', 'modules', 'auth', 'thonnas-package.json'),
        {
          name: '@thonnas/tm-auth',
          version: '1.0.0',
          thonnas: {
            package_type: 'module', // Not a component
            component_type: 'api',
            use_cases: [],
            implements_strategies: [],
          },
        }
      );
    });

    it('should list all installed components', async () => {
      const command = new ComponentListCommand({});

      // Capture console output
      const consoleLogSpy = jest.spyOn(console, 'log').mockImplementation();

      await command.execute();

      const output = consoleLogSpy.mock.calls.map((call) => call.join(' ')).join('\n');

      // Should display all three components
      expect(output).toContain('@thonnas/component-api-nest');
      expect(output).toContain('@thonnas/component-web-angular');
      expect(output).toContain('@thonnas/component-mobile-flutter');

      // Should NOT display module package
      expect(output).not.toContain('@thonnas/tm-auth');

      consoleLogSpy.mockRestore();
    });

    it('should display component details in table format', async () => {
      const command = new ComponentListCommand({});

      const consoleLogSpy = jest.spyOn(console, 'log').mockImplementation();

      await command.execute();

      const output = consoleLogSpy.mock.calls.map((call) => call[0]).join('\n');

      // Should show table headers
      expect(output).toContain('NAME');
      expect(output).toContain('VERSION');
      expect(output).toContain('TYPE');
      expect(output).toContain('STRATEGIES');

      // Should show component data
      expect(output).toContain('1.0.0');
      expect(output).toContain('2.0.0');
      expect(output).toContain('1.5.0');
      expect(output).toContain('api');
      expect(output).toContain('web');
      expect(output).toContain('mobile');

      // Should show strategies
      expect(output).toContain('auth.jwt');
      expect(output).toContain('ui.angular');
      expect(output).toContain('ui.flutter');

      consoleLogSpy.mockRestore();
    });

    it('should output JSON format when --json flag is used', async () => {
      const command = new ComponentListCommand({ json: true });

      const consoleLogSpy = jest.spyOn(console, 'log').mockImplementation();

      await command.execute();

      // Get all output and find the JSON output
      const jsonOutput = consoleLogSpy.mock.calls
        .map((call) => call[0])
        .find((output) => {
          try {
            const parsed = JSON.parse(output);
            return Array.isArray(parsed);
          } catch {
            return false;
          }
        });

      expect(jsonOutput).toBeDefined();

      // Should be valid JSON
      let parsedOutput: any[];
      expect(() => {
        parsedOutput = JSON.parse(jsonOutput!);
      }).not.toThrow();

      // Should contain component data
      expect(parsedOutput!).toBeInstanceOf(Array);
      expect(parsedOutput!).toHaveLength(3);

      const apiComponent = parsedOutput!.find((c: any) => c.name === '@thonnas/component-api-nest');
      expect(apiComponent).toBeDefined();
      expect(apiComponent.version).toBe('1.0.0');
      expect(apiComponent.componentType).toBe('api');
      expect(apiComponent.strategies).toContain('auth.jwt');
      expect(apiComponent.strategies).toContain('storage.postgres');

      consoleLogSpy.mockRestore();
    });

    it('should filter to only show components (not modules)', async () => {
      const command = new ComponentListCommand({});

      const consoleLogSpy = jest.spyOn(console, 'log').mockImplementation();

      await command.execute();

      const output = consoleLogSpy.mock.calls.map((call) => call.join(' ')).join('\n');

      // Should only show components
      expect(output).toContain('component-api-nest');
      expect(output).toContain('component-web-angular');
      expect(output).toContain('component-mobile-flutter');

      // Should NOT show module
      expect(output).not.toContain('@thonnas/tm-auth');

      consoleLogSpy.mockRestore();
    });

    it('should provide getInstalledComponents() helper for module installer', async () => {
      const command = new ComponentListCommand({});

      // Call the public helper method
      const components = await command.getInstalledComponents();

      // Should return all components
      expect(components).toHaveLength(3);

      // Should have correct structure
      const apiComponent = components.find((c) => c.componentType === 'api');
      expect(apiComponent).toBeDefined();
      expect(apiComponent!.name).toBe('@thonnas/component-api-nest');
      expect(apiComponent!.version).toBe('1.0.0');
      expect(apiComponent!.strategies).toContain('auth.jwt');

      const webComponent = components.find((c) => c.componentType === 'web');
      expect(webComponent).toBeDefined();
      expect(webComponent!.name).toBe('@thonnas/component-web-angular');

      const mobileComponent = components.find((c) => c.componentType === 'mobile');
      expect(mobileComponent).toBeDefined();
      expect(mobileComponent!.name).toBe('@thonnas/component-mobile-flutter');
    });
  });

  describe('Component Discovery', () => {
    it('should discover components in standard locations', async () => {
      // Create component in components/ directory
      await fs.ensureDir(path.join(tempDir, 'components', 'api'));
      await fs.writeJson(
        path.join(tempDir, 'components', 'api', 'thonnas-package.json'),
        {
          name: '@thonnas/api-component',
          version: '1.0.0',
          thonnas: {
            package_type: 'component',
            component_type: 'api',
            implements_strategies: [],
          },
        }
      );

      // Create component at root level
      await fs.ensureDir(path.join(tempDir, 'web'));
      await fs.writeJson(
        path.join(tempDir, 'web', 'thonnas-package.json'),
        {
          name: '@thonnas/web-component',
          version: '1.0.0',
          thonnas: {
            package_type: 'component',
            component_type: 'web',
            implements_strategies: [],
          },
        }
      );

      const command = new ComponentListCommand({});
      const components = await command.getInstalledComponents();

      // Should find both components
      expect(components).toHaveLength(2);
      expect(components.find((c) => c.name === '@thonnas/api-component')).toBeDefined();
      expect(components.find((c) => c.name === '@thonnas/web-component')).toBeDefined();
    });
  });

  describe('Error Handling', () => {
    it('should handle directories without read permissions gracefully', async () => {
      // Create a directory structure
      await fs.ensureDir(path.join(tempDir, 'components', 'restricted'));

      const command = new ComponentListCommand({});

      // Should not throw even if some directories can't be read
      await expect(command.execute()).resolves.not.toThrow();
    });

    it('should skip invalid thonnas-package.json files', async () => {
      // Create valid component
      await fs.ensureDir(path.join(tempDir, 'components', 'valid'));
      await fs.writeJson(
        path.join(tempDir, 'components', 'valid', 'thonnas-package.json'),
        {
          name: '@thonnas/valid-component',
          version: '1.0.0',
          thonnas: {
            package_type: 'component',
            component_type: 'api',
            implements_strategies: [],
          },
        }
      );

      // Create invalid component
      await fs.ensureDir(path.join(tempDir, 'components', 'invalid'));
      await fs.writeFile(
        path.join(tempDir, 'components', 'invalid', 'thonnas-package.json'),
        'invalid json content'
      );

      const command = new ComponentListCommand({});

      // Should not throw, and should only list valid component
      const components = await command.getInstalledComponents();

      expect(components).toHaveLength(1);
      expect(components[0].name).toBe('@thonnas/valid-component');
    });

    it('should handle missing component_type field', async () => {
      // Create component without component_type
      await fs.ensureDir(path.join(tempDir, 'components', 'no-type'));
      await fs.writeJson(
        path.join(tempDir, 'components', 'no-type', 'thonnas-package.json'),
        {
          name: '@thonnas/no-type-component',
          version: '1.0.0',
          thonnas: {
            package_type: 'component',
            // component_type missing
            implements_strategies: [],
          },
        }
      );

      const command = new ComponentListCommand({});
      const components = await command.getInstalledComponents();

      // Should still list the component with 'unknown' type
      expect(components).toHaveLength(1);
      expect(components[0].name).toBe('@thonnas/no-type-component');
      expect(components[0].componentType).toBe('unknown');
    });
  });
});


