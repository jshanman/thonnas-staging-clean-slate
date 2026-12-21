/**
 * Environment detection unit tests
 */

import { Environment } from '../environment';
import { mockEnv } from '../../../test/setup';

describe('Environment', () => {
  describe('isCI', () => {
    it('should detect CI when CI env var is set', () => {
      const restore = mockEnv({ CI: 'true' });
      expect(Environment.isCI()).toBe(true);
      restore();
    });

    it('should detect GitHub Actions', () => {
      const restore = mockEnv({ GITHUB_ACTIONS: 'true' });
      expect(Environment.isCI()).toBe(true);
      restore();
    });

    it('should detect GitLab CI', () => {
      const restore = mockEnv({ GITLAB_CI: 'true' });
      expect(Environment.isCI()).toBe(true);
      restore();
    });

    it('should detect CircleCI', () => {
      const restore = mockEnv({ CIRCLECI: 'true' });
      expect(Environment.isCI()).toBe(true);
      restore();
    });

    it('should detect Jenkins', () => {
      const restore = mockEnv({ JENKINS_URL: 'http://jenkins.example.com' });
      expect(Environment.isCI()).toBe(true);
      restore();
    });

    it('should detect Travis CI', () => {
      const restore = mockEnv({ TRAVIS: 'true' });
      expect(Environment.isCI()).toBe(true);
      restore();
    });

    it('should detect Buildkite', () => {
      const restore = mockEnv({ BUILDKITE: 'true' });
      expect(Environment.isCI()).toBe(true);
      restore();
    });

    it('should detect Drone CI', () => {
      const restore = mockEnv({ DRONE: 'true' });
      expect(Environment.isCI()).toBe(true);
      restore();
    });

    it('should return false when not in CI', () => {
      const restore = mockEnv({
        CI: undefined,
        GITHUB_ACTIONS: undefined,
        GITLAB_CI: undefined,
        CIRCLECI: undefined,
        JENKINS_URL: undefined,
        TRAVIS: undefined,
        BUILDKITE: undefined,
        DRONE: undefined,
      });
      expect(Environment.isCI()).toBe(false);
      restore();
    });
  });

  describe('isTTY', () => {
    it('should detect TTY when stdout.isTTY is true', () => {
      const originalIsTTY = process.stdout.isTTY;
      Object.defineProperty(process.stdout, 'isTTY', {
        value: true,
        writable: true,
        configurable: true,
      });
      
      expect(Environment.isTTY()).toBe(true);
      
      Object.defineProperty(process.stdout, 'isTTY', {
        value: originalIsTTY,
        writable: true,
        configurable: true,
      });
    });

    it('should return false when stdout.isTTY is false', () => {
      const originalIsTTY = process.stdout.isTTY;
      Object.defineProperty(process.stdout, 'isTTY', {
        value: false,
        writable: true,
        configurable: true,
      });
      
      expect(Environment.isTTY()).toBe(false);
      
      Object.defineProperty(process.stdout, 'isTTY', {
        value: originalIsTTY,
        writable: true,
        configurable: true,
      });
    });
  });

  describe('supportsColor', () => {
    let originalIsTTY: boolean | undefined;

    beforeEach(() => {
      originalIsTTY = process.stdout.isTTY;
    });

    afterEach(() => {
      Object.defineProperty(process.stdout, 'isTTY', {
        value: originalIsTTY,
        writable: true,
        configurable: true,
      });
    });

    it('should return false when NO_COLOR is set', () => {
      const restore = mockEnv({ NO_COLOR: '1' });
      expect(Environment.supportsColor()).toBe(false);
      restore();
    });

    it('should return true when FORCE_COLOR is set', () => {
      const restore = mockEnv({ FORCE_COLOR: '1', NO_COLOR: undefined });
      expect(Environment.supportsColor()).toBe(true);
      restore();
    });

    it('should return false when not a TTY', () => {
      const restore = mockEnv({ NO_COLOR: undefined, FORCE_COLOR: undefined });
      Object.defineProperty(process.stdout, 'isTTY', {
        value: false,
        writable: true,
        configurable: true,
      });
      
      expect(Environment.supportsColor()).toBe(false);
      restore();
    });

    it('should return false when TERM is dumb', () => {
      const restore = mockEnv({ TERM: 'dumb', NO_COLOR: undefined, FORCE_COLOR: undefined });
      Object.defineProperty(process.stdout, 'isTTY', {
        value: true,
        writable: true,
        configurable: true,
      });
      
      expect(Environment.supportsColor()).toBe(false);
      restore();
    });

    it('should return true for modern terminals', () => {
      const restore = mockEnv({ 
        TERM: 'xterm-256color', 
        NO_COLOR: undefined, 
        FORCE_COLOR: undefined 
      });
      Object.defineProperty(process.stdout, 'isTTY', {
        value: true,
        writable: true,
        configurable: true,
      });
      
      expect(Environment.supportsColor()).toBe(true);
      restore();
    });

    it('should prefer NO_COLOR over FORCE_COLOR', () => {
      const restore = mockEnv({ NO_COLOR: '1', FORCE_COLOR: '1' });
      expect(Environment.supportsColor()).toBe(false);
      restore();
    });
  });

  describe('isInteractive', () => {
    let originalIsTTY: boolean | undefined;

    beforeEach(() => {
      originalIsTTY = process.stdout.isTTY;
    });

    afterEach(() => {
      Object.defineProperty(process.stdout, 'isTTY', {
        value: originalIsTTY,
        writable: true,
        configurable: true,
      });
    });

    it('should return true when not CI and has TTY', () => {
      const restore = mockEnv({
        CI: undefined,
        GITHUB_ACTIONS: undefined,
        GITLAB_CI: undefined,
        CIRCLECI: undefined,
        JENKINS_URL: undefined,
      });
      Object.defineProperty(process.stdout, 'isTTY', {
        value: true,
        writable: true,
        configurable: true,
      });
      
      expect(Environment.isInteractive()).toBe(true);
      restore();
    });

    it('should return false when in CI', () => {
      const restore = mockEnv({ CI: 'true' });
      Object.defineProperty(process.stdout, 'isTTY', {
        value: true,
        writable: true,
        configurable: true,
      });
      
      expect(Environment.isInteractive()).toBe(false);
      restore();
    });

    it('should return false when no TTY', () => {
      const restore = mockEnv({ CI: undefined });
      Object.defineProperty(process.stdout, 'isTTY', {
        value: false,
        writable: true,
        configurable: true,
      });
      
      expect(Environment.isInteractive()).toBe(false);
      restore();
    });
  });

  describe('platform detection', () => {
    it('should return current platform', () => {
      expect(Environment.getPlatform()).toBe(process.platform);
    });

    it('should detect Windows', () => {
      const originalPlatform = process.platform;
      Object.defineProperty(process, 'platform', {
        value: 'win32',
        writable: true,
        configurable: true,
      });
      
      expect(Environment.isWindows()).toBe(true);
      expect(Environment.isMacOS()).toBe(false);
      expect(Environment.isLinux()).toBe(false);
      
      Object.defineProperty(process, 'platform', {
        value: originalPlatform,
        writable: true,
        configurable: true,
      });
    });

    it('should detect macOS', () => {
      const originalPlatform = process.platform;
      Object.defineProperty(process, 'platform', {
        value: 'darwin',
        writable: true,
        configurable: true,
      });
      
      expect(Environment.isWindows()).toBe(false);
      expect(Environment.isMacOS()).toBe(true);
      expect(Environment.isLinux()).toBe(false);
      
      Object.defineProperty(process, 'platform', {
        value: originalPlatform,
        writable: true,
        configurable: true,
      });
    });

    it('should detect Linux', () => {
      const originalPlatform = process.platform;
      Object.defineProperty(process, 'platform', {
        value: 'linux',
        writable: true,
        configurable: true,
      });
      
      expect(Environment.isWindows()).toBe(false);
      expect(Environment.isMacOS()).toBe(false);
      expect(Environment.isLinux()).toBe(true);
      
      Object.defineProperty(process, 'platform', {
        value: originalPlatform,
        writable: true,
        configurable: true,
      });
    });
  });

  describe('Node.js version', () => {
    it('should return Node.js version', () => {
      expect(Environment.getNodeVersion()).toBe(process.version);
    });

    it('should check if Node version meets minimum requirement', () => {
      // Current Node version should be >= 18.0.0 (from package.json)
      expect(Environment.checkNodeVersion('18.0.0')).toBe(true);
      expect(Environment.checkNodeVersion('14.0.0')).toBe(true);
    });

    it('should return false for future versions', () => {
      expect(Environment.checkNodeVersion('999.0.0')).toBe(false);
    });

    it('should enforce minor and patch components of the floor', () => {
      const original = process.version;
      try {
        Object.defineProperty(process, 'version', { value: 'v22.21.9', configurable: true });
        expect(Environment.checkNodeVersion('22.22.2')).toBe(false);
        Object.defineProperty(process, 'version', { value: 'v22.22.1', configurable: true });
        expect(Environment.checkNodeVersion('22.22.2')).toBe(false);
        Object.defineProperty(process, 'version', { value: 'v22.22.2', configurable: true });
        expect(Environment.checkNodeVersion('22.22.2')).toBe(true);
        Object.defineProperty(process, 'version', { value: 'v24.0.0', configurable: true });
        expect(Environment.checkNodeVersion('22.22.2')).toBe(true);
      } finally {
        Object.defineProperty(process, 'version', { value: original, configurable: true });
      }
    });
  });
});


