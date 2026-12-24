/**
 * CLI initialization integration tests
 */

import { execSync } from 'child_process';
import * as path from 'path';

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

describe('CLI Initialization', () => {
  const binPath = path.join(__dirname, '../../bin/thonnas');
  const nodeCmd = `node ${binPath}`;

  describe('basic execution', () => {
    it('should run without errors', () => {
      expect(() => {
        execSync(`${nodeCmd} --help`, { encoding: 'utf-8' });
      }).not.toThrow();
    });

    it('should exit with code 0 for help', () => {
      const result = execSync(`${nodeCmd} --help`, { encoding: 'utf-8' });
      expect(result).toBeTruthy();
    });
  });

  describe('version flag', () => {
    it('should display version with --version', () => {
      const output = execSync(`${nodeCmd} --version`, { encoding: 'utf-8' });
      
      expect(output.trim()).toMatch(SEMVER);
    });

    it('should display version with -V', () => {
      const output = execSync(`${nodeCmd} -V`, { encoding: 'utf-8' });
      
      expect(output.trim()).toMatch(SEMVER);
    });

    it('should show help for -v without a subcommand (not version)', () => {
      try {
        const output = execSync(`${nodeCmd} -v`, { encoding: 'utf-8', stdio: 'pipe' });
        expect(output).toContain('Usage: thonnas');
        expect(output.trim()).not.toMatch(SEMVER);
      } catch (error: any) {
        const output = (error.stdout || error.stderr || '').toString();
        expect(output).toContain('Usage: thonnas');
        expect(output.trim()).not.toMatch(SEMVER);
      }
    });
  });

  describe('help flag', () => {
    it('should display help with --help', () => {
      const output = execSync(`${nodeCmd} --help`, { encoding: 'utf-8' });
      
      expect(output).toContain('Usage: thonnas');
      expect(output).toContain('Options:');
      expect(output).toContain('Commands:');
    });

    it('should display help with -h', () => {
      const output = execSync(`${nodeCmd} -h`, { encoding: 'utf-8' });
      
      expect(output).toContain('Usage: thonnas');
    });

    it('should show help when no command provided', () => {
      // Commander outputs help to stdout even without error
      // This is expected behavior and should not throw
      try {
        const output = execSync(nodeCmd, { encoding: 'utf-8', stdio: 'pipe' });
        expect(output).toContain('Usage: thonnas');
      } catch (error: any) {
        // If it exits with an error, the output should still be in stderr or stdout
        const output = error.stdout || error.stderr || '';
        expect(output.toString()).toContain('Usage: thonnas');
      }
    });
  });

  describe('global flags', () => {
    it('should accept --verbose flag', () => {
      const output = execSync(`${nodeCmd} --verbose --help`, { encoding: 'utf-8' });
      
      expect(output).toContain('Usage: thonnas');
    });

    it('should accept -v shorthand for verbose', () => {
      const output = execSync(`${nodeCmd} -v --help`, { encoding: 'utf-8' });
      
      expect(output).toContain('Usage: thonnas');
    });

    it('should accept --debug flag', () => {
      const output = execSync(`${nodeCmd} --debug --help`, { encoding: 'utf-8' });
      
      expect(output).toContain('Usage: thonnas');
    });

    it('should accept --json flag', () => {
      const output = execSync(`${nodeCmd} --json --version`, { encoding: 'utf-8' });
      
      // JSON mode should still output version
      expect(output.trim()).toMatch(SEMVER);
    });

    it('should accept --quiet flag', () => {
      const output = execSync(`${nodeCmd} --quiet --help`, { encoding: 'utf-8' });
      
      expect(output).toContain('Usage: thonnas');
    });

    it('should accept --dry-run flag', () => {
      const output = execSync(`${nodeCmd} --dry-run --help`, { encoding: 'utf-8' });
      
      expect(output).toContain('Usage: thonnas');
    });

    it('should accept --yes flag', () => {
      const output = execSync(`${nodeCmd} --yes --help`, { encoding: 'utf-8' });
      
      expect(output).toContain('Usage: thonnas');
    });

    it('should accept --force flag', () => {
      const output = execSync(`${nodeCmd} --force --help`, { encoding: 'utf-8' });
      
      expect(output).toContain('Usage: thonnas');
    });
  });

  describe('flag combinations', () => {
    it('should handle multiple flags together', () => {
      const output = execSync(`${nodeCmd} --verbose --json --help`, { encoding: 'utf-8' });
      
      expect(output).toContain('Usage: thonnas');
    });

    it('should handle -y shorthand', () => {
      const output = execSync(`${nodeCmd} -y --help`, { encoding: 'utf-8' });
      
      expect(output).toContain('Usage: thonnas');
    });
  });

  describe('invalid flags', () => {
    it('should show error for invalid flag', () => {
      try {
        execSync(`${nodeCmd} --invalid-flag`, { 
          encoding: 'utf-8',
          stdio: 'pipe' 
        });
        fail('Should have thrown an error');
      } catch (error: any) {
        // Commander exits with code 1 for unknown options
        expect(error.status).toBe(1);
        expect(error.stderr.toString()).toContain('unknown option');
      }
    });
  });

  describe('command structure', () => {
    it('should list available commands in help', () => {
      const output = execSync(`${nodeCmd} --help`, { encoding: 'utf-8' });
      
      expect(output).toContain('init');
      expect(output).toContain('component');
      expect(output).toContain('module');
    });

    it('should show component subcommands', () => {
      const output = execSync(`${nodeCmd} component --help`, { encoding: 'utf-8' });
      
      expect(output).toContain('install');
      expect(output).toContain('list');
    });

    it('should show module subcommands', () => {
      const output = execSync(`${nodeCmd} module --help`, { encoding: 'utf-8' });
      
      expect(output).toContain('install');
      expect(output).toContain('list');
    });

    it('should support component alias "c"', () => {
      const output = execSync(`${nodeCmd} c --help`, { encoding: 'utf-8' });
      
      expect(output).toContain('component');
    });

    it('should support module alias "m"', () => {
      const output = execSync(`${nodeCmd} m --help`, { encoding: 'utf-8' });
      
      expect(output).toContain('module');
    });
  });
});


