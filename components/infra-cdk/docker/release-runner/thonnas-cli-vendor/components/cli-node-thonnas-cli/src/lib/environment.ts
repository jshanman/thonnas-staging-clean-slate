/**
 * Environment detection for CI, TTY, colors, and interactive mode
 */

import * as semver from 'semver';

class EnvironmentClass {
  /**
   * Check if running in a CI environment
   */
  isCI(): boolean {
    return !!(
      process.env.CI || // Generic CI
      process.env.GITHUB_ACTIONS || // GitHub Actions
      process.env.GITLAB_CI || // GitLab CI
      process.env.CIRCLECI || // CircleCI
      process.env.JENKINS_URL || // Jenkins
      process.env.TRAVIS || // Travis CI
      process.env.BUILDKITE || // Buildkite
      process.env.DRONE // Drone CI
    );
  }

  /**
   * Check if stdout is a TTY (terminal)
   */
  isTTY(): boolean {
    return !!(process.stdout && process.stdout.isTTY);
  }

  /**
   * Check if colors are supported
   * Respects NO_COLOR environment variable
   */
  supportsColor(): boolean {
    // Respect NO_COLOR environment variable (https://no-color.org/)
    if (process.env.NO_COLOR) {
      return false;
    }

    // Force color if FORCE_COLOR is set
    if (process.env.FORCE_COLOR) {
      return true;
    }

    // Check if TTY supports colors
    if (!this.isTTY()) {
      return false;
    }

    // Check TERM environment variable first (before platform-specific checks)
    const term = process.env.TERM || '';
    if (term === 'dumb') {
      return false;
    }

    // Windows 10+ supports colors
    if (process.platform === 'win32') {
      return true;
    }

    // Most modern terminals support colors
    return true;
  }

  /**
   * Check if running in interactive mode
   * (not CI and has TTY)
   */
  isInteractive(): boolean {
    return !this.isCI() && this.isTTY();
  }

  /**
   * Get the current platform
   */
  getPlatform(): NodeJS.Platform {
    return process.platform;
  }

  /**
   * Check if running on Windows
   */
  isWindows(): boolean {
    return process.platform === 'win32';
  }

  /**
   * Check if running on macOS
   */
  isMacOS(): boolean {
    return process.platform === 'darwin';
  }

  /**
   * Check if running on Linux
   */
  isLinux(): boolean {
    return process.platform === 'linux';
  }

  /**
   * Get Node.js version
   */
  getNodeVersion(): string {
    return process.version;
  }

  /**
   * Check if Node.js version meets minimum requirement
   */
  // @intent Compare full semver so a raised minor/patch floor is enforced at startup
  checkNodeVersion(minVersion: string): boolean {
    const current = semver.coerce(process.version);
    const min = semver.coerce(minVersion);
    if (!current || !min) return false;
    return semver.gte(current, min);
  }
}

// Export singleton instance
export const Environment = new EnvironmentClass();


