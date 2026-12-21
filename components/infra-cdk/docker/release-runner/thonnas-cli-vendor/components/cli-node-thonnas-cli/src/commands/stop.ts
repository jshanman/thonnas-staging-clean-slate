/**
 * Stop Command — run scripts/stop.{env}.sh or scripts/stop.sh for discoverable components
 *
 * Loops through all components; prefers scripts/stop.{env}.sh, falls back to scripts/stop.sh.
 * Environment defaults to "development" when --env is not set.
 * --reset is passed through to scripts (e.g. docker compose down -v --rmi local).
 */

import { exec } from 'child_process';
import { promisify } from 'util';
import * as path from 'path';
import * as fs from 'fs-extra';
import { discoverComponents, shouldSkipByPatterns } from '../lib/discovery';
import { Logger } from '../lib/logger';
import { CommandBase } from '../lib/command-base';
import { GlobalOptions } from '../lib/types';
import { findThonnasProjectRoot } from '../lib/thonnas-project-root';
import { mergeThonnasScriptChildEnv } from '../lib/thonnas-script-env';

const execAsync = promisify(exec);

export interface StopCommandOptions extends GlobalOptions {
  env?: string;
  /** Glob patterns for component names to skip (e.g. "mobile*") */
  skip?: string[];
  reset?: boolean;
}

// @intent Orchestrate env-specific stop scripts via scripts/stop.{env}.sh per component
export class StopCommand extends CommandBase {
  private readonly stopOpts: StopCommandOptions;

  constructor(options: StopCommandOptions = {}) {
    super(options);
    this.stopOpts = options;
  }

  getCommandName(): string {
    return 'stop';
  }

  getTransactionId(): string {
    return `stop-${Date.now()}`;
  }

  async execute(): Promise<void> {
    await this.runPreflightChecks({
      requiresGitRepo: false,
      requiresCleanGit: false,
      requiresLock: false,
      checkNodeVersion: true,
    });

    const projectRoot = findThonnasProjectRoot(process.cwd());
    const env = this.stopOpts.env ?? 'development';
    const scriptName = `stop.${env}.sh`;
    const fallbackName = 'stop.sh';

    const components = await discoverComponents(projectRoot);
    const skipPatterns = this.stopOpts.skip ?? [];
    const toRun: { componentKey: string; scriptPath: string; path: string }[] = [];

    for (const comp of components) {
      const componentKey = path.basename(comp.path);
      if (shouldSkipByPatterns(componentKey, undefined, skipPatterns)) continue;
      const envScriptPath = path.join(comp.path, 'scripts', scriptName);
      const fallbackScriptPath = path.join(comp.path, 'scripts', fallbackName);
      let scriptPath: string | null = null;
      if (await fs.pathExists(envScriptPath)) {
        scriptPath = envScriptPath;
      } else if (await fs.pathExists(fallbackScriptPath)) {
        scriptPath = fallbackScriptPath;
      }
      if (scriptPath) {
        toRun.push({ componentKey, scriptPath, path: comp.path });
      }
    }

    if (toRun.length === 0) {
      Logger.info(`No components with scripts/${scriptName} or scripts/${fallbackName} found.`);
      Logger.info(`Add scripts/${scriptName} or scripts/${fallbackName} in component directories to stop.`);
      return;
    }

    const scriptArgs = this.stopOpts.reset ? ['--reset'] : [];

    if (!this.options.quiet) {
      Logger.info(`Stopping components for env=${env} (${toRun.length} script(s))${scriptArgs.length ? ' with --reset' : ''}`);
    }

    const childEnv = await mergeThonnasScriptChildEnv(projectRoot, { configEnv: env });

    for (const unit of toRun) {
      if (!this.options.quiet) {
        Logger.info(`\n=== Stopping ${unit.componentKey} ===`);
      }
      try {
        const argsStr = scriptArgs.length ? ` ${scriptArgs.join(' ')}` : '';
        const { stdout, stderr } = await execAsync(`bash "${unit.scriptPath}"${argsStr}`, {
          encoding: 'utf8',
          cwd: unit.path,
          env: childEnv,
        });
        if (this.stopOpts.verbose) {
          if (stdout) process.stdout.write(stdout);
          if (stderr) process.stderr.write(stderr);
        } else {
          if (stderr && stderr.trim()) Logger.verbose(`stderr from ${unit.componentKey}: ${stderr.trim()}`);
          if (stdout && stdout.trim()) Logger.verbose(`stdout: ${stdout.trim()}`);
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const stdout = (err as { stdout?: string })?.stdout;
        const stderr = (err as { stderr?: string })?.stderr;
        if (this.stopOpts.verbose && (stdout || stderr)) {
          if (stdout) process.stdout.write(stdout);
          if (stderr) process.stderr.write(stderr);
        }
        Logger.error(`Stop failed for ${unit.componentKey}: ${message}`);
        process.exitCode = 1;
        return;
      }
    }

    if (!this.options.quiet) {
      Logger.info(`\n=== Stopped ${toRun.length} component(s) ===`);
    }
  }
}

