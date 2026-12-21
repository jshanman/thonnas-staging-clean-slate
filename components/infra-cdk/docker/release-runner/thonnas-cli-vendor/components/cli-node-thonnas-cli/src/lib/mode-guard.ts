/**
 * Mode Guard — enforces workspace/project mode requirements for CLI commands.
 */

import { ConfigManager } from './config-manager';

// @intent Provide structured error with mode context and exit code 2 for CLI (AC-AI-1.3)
export class ModeError extends Error {
  readonly requiredMode: 'workspace' | 'project';
  readonly currentMode: 'workspace' | 'project';
  readonly exitCode: number = 2;

  constructor(
    commandName: string,
    requiredMode: 'workspace' | 'project',
    currentMode: 'workspace' | 'project',
  ) {
    const switchHint = `thonnas pref set mode ${requiredMode}`;
    super(
      `Command "${commandName}" requires ${requiredMode} mode, but current mode is ${currentMode}. ` +
      `Run \`${switchHint}\` or set THONNAS_MODE=${requiredMode} to switch.`,
    );
    this.name = 'ModeError';
    this.requiredMode = requiredMode;
    this.currentMode = currentMode;
  }
}

// @intent Centralise mode detection with env-var override for CI and testing
export class ModeGuard {
  /**
   * Get the current CLI mode.
   * Resolution order:
   *   1. THONNAS_MODE env var (highest priority — useful in CI)
   *   2. `mode` field in project/preferences/thonnas-cli.json
   *   3. Default: 'project'
   */
  async getCurrentMode(): Promise<'workspace' | 'project'> {
    const envMode = process.env.THONNAS_MODE;
    if (envMode === 'workspace' || envMode === 'project') {
      return envMode;
    }

    const preferences = await ConfigManager.loadPreferences();
    return preferences.mode ?? 'project';
  }

  /**
   * Throw ModeError if the current mode is not 'workspace'.
   */
  async requireWorkspaceMode(commandName: string): Promise<void> {
    const current = await this.getCurrentMode();
    if (current !== 'workspace') {
      throw new ModeError(commandName, 'workspace', current);
    }
  }

  /**
   * Throw ModeError if the current mode is not 'project'.
   */
  async requireProjectMode(commandName: string): Promise<void> {
    const current = await this.getCurrentMode();
    if (current !== 'project') {
      throw new ModeError(commandName, 'project', current);
    }
  }
}

