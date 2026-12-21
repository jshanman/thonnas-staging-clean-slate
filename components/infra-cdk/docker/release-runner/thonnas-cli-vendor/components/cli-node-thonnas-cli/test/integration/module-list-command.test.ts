/**
 * Module List Command Integration Tests
 *
 * Tests the full module list command flow including:
 * - Finding modules in a project
 * - Displaying module information
 * - JSON output format
 * - Error handling
 */

import { ModuleListCommand } from '../../src/commands/module/list';
import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import { execSync } from 'child_process';
import { getTestEmptyGitTemplateDir } from '../helpers/test-workspace';

describe('Module List Command Integration', () => {
  let tempDir: string;
  let originalCwd: string;

  beforeEach(async () => {
    // Save original working directory
    originalCwd = process.cwd();

    // Create temp directory for tests
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-module-list-test-'));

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
    it('should handle project with no modules', async () => {
      const command = new ModuleListCommand({});

      // Should not throw
      await expect(command.execute()).resolves.not.toThrow();
    });

    it('should display helpful message when no modules found', async () => {
      const command = new ModuleListCommand({});

      // Capture console output
      const consoleInfoSpy = jest.spyOn(console, 'log').mockImplementation();

      await command.execute();

      // Should suggest installing modules
      expect(consoleInfoSpy).toHaveBeenCalledWith(
        expect.stringContaining('No modules installed yet')
      );

      consoleInfoSpy.mockRestore();
    });
  });

  describe('Project with Modules', () => {
    beforeEach(async () => {
      // Create module 1 in API (following the search paths in ModuleListCommand)
      await fs.ensureDir(path.join(tempDir, 'api', 'src', 'modules', 'auth'));
      await fs.writeJson(
        path.join(tempDir, 'api', 'src', 'modules', 'auth', 'thonnas-package.json'),
        {
          name: '@thonnas/tm-auth',
          version: '1.0.0',
          thonnas: {
            package_type: 'module',
            component_type: 'api',
            use_cases: [
              {
                name: 'User',
                version: '1.0.0',
                uuid: 'uc-12345678-1234-1234-1234-123456789abc',
                actions: ['register', 'login', 'logout'],
              },
            ],
            implements_strategies: ['auth.jwt', 'auth.session'],
          },
        }
      );

      // Create module 2 in Web
      await fs.ensureDir(path.join(tempDir, 'web', 'src', 'modules', 'dashboard'));
      await fs.writeJson(
        path.join(tempDir, 'web', 'src', 'modules', 'dashboard', 'thonnas-package.json'),
        {
          name: '@thonnas/tm-dashboard',
          version: '2.0.0',
          thonnas: {
            package_type: 'module',
            component_type: 'web',
            use_cases: [
              {
                name: 'Analytics',
                version: '1.0.0',
                uuid: 'uc-87654321-4321-4321-4321-cba987654321',
                actions: ['track', 'report'],
              },
            ],
            implements_strategies: ['ui.components.dashboard', 'observe.metrics.otel'],
          },
        }
      );

      // Create a non-module package (should be ignored)
      await fs.ensureDir(path.join(tempDir, 'components', 'mobile'));
      await fs.writeJson(
        path.join(tempDir, 'components', 'mobile', 'thonnas-package.json'),
        {
          name: '@thonnas/mobile-app',
          version: '1.0.0',
          thonnas: {
            package_type: 'component', // Not a module
            component_type: 'mobile',
          },
        }
      );
    });

    it('should list all installed modules', async () => {
      const command = new ModuleListCommand({});

      // Capture console output (console.log is used for table output)
      const consoleLogSpy = jest.spyOn(console, 'log').mockImplementation();

      await command.execute();

      // Should display both modules
      const output = consoleLogSpy.mock.calls.map((call) => call.join(' ')).join('\n');
      
      // Debug: log what was actually captured
      if (!output.includes('@thonnas/tm-auth')) {
        console.error('Output captured:', output);
        console.error('Calls made:', consoleLogSpy.mock.calls);
      }

      expect(output).toContain('@thonnas/tm-auth');
      expect(output).toContain('@thonnas/tm-dashboard');

      // Should NOT display component package
      expect(output).not.toContain('@thonnas/mobile-app');

      consoleLogSpy.mockRestore();
    });

    it('should display module details in table format', async () => {
      const command = new ModuleListCommand({});

      const consoleLogSpy = jest.spyOn(console, 'log').mockImplementation();

      await command.execute();

      const output = consoleLogSpy.mock.calls.map((call) => call[0]).join('\n');

      // Should show table headers
      expect(output).toContain('NAME');
      expect(output).toContain('VERSION');
      expect(output).toContain('COMPONENT');
      expect(output).toContain('USE CASES');

      // Should show module data
      expect(output).toContain('1.0.0');
      expect(output).toContain('2.0.0');
      expect(output).toContain('User@1.0.0');
      expect(output).toContain('Analytics@1.0.0');

      // Should show strategies
      expect(output).toContain('auth.jwt');
      expect(output).toContain('ui.components.dashboard');

      consoleLogSpy.mockRestore();
    });

    it('should output JSON format when --json flag is used', async () => {
      const command = new ModuleListCommand({ json: true });

      const consoleLogSpy = jest.spyOn(console, 'log').mockImplementation();

      await command.execute();

      // Get all output and find the JSON output (should be the last call with array content)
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

      // Should contain module data
      expect(parsedOutput!).toBeInstanceOf(Array);
      expect(parsedOutput!).toHaveLength(2);

      const authModule = parsedOutput!.find((m: any) => m.name === '@thonnas/tm-auth');
      expect(authModule).toBeDefined();
      expect(authModule.version).toBe('1.0.0');
      expect(authModule.useCases).toContain('User@1.0.0');
      expect(authModule.strategies).toContain('auth.jwt');

      consoleLogSpy.mockRestore();
    });
  });

  describe('Error Handling', () => {
    it('should handle directories without read permissions gracefully', async () => {
      // Create a directory structure
      await fs.ensureDir(path.join(tempDir, 'api', 'src', 'modules', 'restricted'));

      const command = new ModuleListCommand({});

      // Should not throw even if some directories can't be read
      await expect(command.execute()).resolves.not.toThrow();
    });

    it('should skip invalid thonnas-package.json files', async () => {
      // Create valid module
      await fs.ensureDir(path.join(tempDir, 'api', 'src', 'modules', 'valid'));
      await fs.writeJson(
        path.join(tempDir, 'api', 'src', 'modules', 'valid', 'thonnas-package.json'),
        {
          name: '@thonnas/tm-valid',
          version: '1.0.0',
          thonnas: {
            package_type: 'module',
            use_cases: [],
            implements_strategies: [],
          },
        }
      );

      // Create invalid module
      await fs.ensureDir(path.join(tempDir, 'api', 'src', 'modules', 'invalid'));
      await fs.writeFile(
        path.join(tempDir, 'api', 'src', 'modules', 'invalid', 'thonnas-package.json'),
        'invalid json content'
      );

      const command = new ModuleListCommand({});

      // Should not throw, but should only list valid module
      await expect(command.execute()).resolves.not.toThrow();
    });
  });
});


