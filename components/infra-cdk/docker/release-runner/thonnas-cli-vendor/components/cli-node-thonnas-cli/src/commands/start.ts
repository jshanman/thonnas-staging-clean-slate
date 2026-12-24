/**
 * Start Command — run scripts/start.{env}.sh or scripts/start.sh for discoverable components
 *
 * Loops through all components; prefers scripts/start.{env}.sh, falls back to scripts/start.sh.
 * Environment defaults to "development" when --env is not set.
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
import { discardNewReservations, mergeThonnasScriptChildEnv } from '../lib/thonnas-script-env';

const execAsync = promisify(exec);

export interface StartCommandOptions extends GlobalOptions {
  env?: string;
  /** Glob patterns for component names to skip (e.g. "mobile*") */
  skip?: string[];
}

// @intent Orchestrate env-specific start scripts via scripts/start.{env}.sh per component
export class StartCommand extends CommandBase {
  private readonly startOpts: StartCommandOptions;

  constructor(options: StartCommandOptions = {}) {
    super(options);
    this.startOpts = options;
  }

  getCommandName(): string {
    return 'start';
  }

  getTransactionId(): string {
    return `start-${Date.now()}`;
  }

  async execute(): Promise<void> {
    await this.runPreflightChecks({
      requiresGitRepo: false,
      requiresCleanGit: false,
      requiresLock: false,
      checkNodeVersion: true,
    });

    const projectRoot = findThonnasProjectRoot(process.cwd());
    const env = this.startOpts.env ?? 'development';
    const scriptName = `start.${env}.sh`;
    const fallbackName = 'start.sh';

    const components = await discoverComponents(projectRoot);
    const skipPatterns = this.startOpts.skip ?? [];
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
      Logger.info(`Add scripts/${scriptName} or scripts/${fallbackName} in component directories to start.`);
      return;
    }

    if (!this.options.quiet) {
      Logger.info(`Starting components for env=${env} (${toRun.length} script(s))`);
    }

    const childEnv = await mergeThonnasScriptChildEnv(projectRoot, { configEnv: env, instance: 'allocate' });

    for (const unit of toRun) {
      if (!this.options.quiet) {
        Logger.info(`\n=== Starting ${unit.componentKey} ===`);
      }
      try {
        const { stdout, stderr } = await execAsync(`bash "${unit.scriptPath}"`, {
          encoding: 'utf8',
          cwd: unit.path,
          env: childEnv,
        });
        if (this.startOpts.verbose) {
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
        if (this.startOpts.verbose && (stdout || stderr)) {
          if (stdout) process.stdout.write(stdout);
          if (stderr) process.stderr.write(stderr);
        }
        Logger.error(`Start failed for ${unit.componentKey}: ${message}`);
        process.exitCode = 1;
        // Ports this run reserved but never bound are not kept (ports a started component holds are)
        await discardNewReservations(projectRoot);
        return;
      }
    }

    if (!this.options.quiet) {
      Logger.info(`\n=== Started ${toRun.length} component(s) ===`);
    }
    if (!this.options.quiet) await this.reportMovedPorts(projectRoot, env);
  }

  /**
   * @intent Tell the user which host ports moved off their defaults (in use elsewhere or held by another checkout)
   * so URLs in docs written for the default ports can be translated.
   * @usecase LocalInstanceIsolation
   */
  private async reportMovedPorts(projectRoot: string, env: string): Promise<void> {
    try {
      const { resolveInstance } = await import('../lib/local-instances/resolve');
      const resolved = await resolveInstance(projectRoot, { mode: 'read', configEnv: env });
      const moved = Object.entries(resolved?.ports ?? {}).filter(
        ([key, port]) => resolved?.portDefaults?.[key] !== undefined && resolved.portDefaults[key] !== port,
      );
      if (moved.length === 0) return;
      Logger.info('Host ports that differ from their defaults for this checkout:');
      for (const [key, port] of moved) {
        Logger.info(`  ${key}: ${resolved?.portDefaults?.[key]} -> ${port}`);
      }
    } catch (err) {
      Logger.debug(`Skipping moved-port report: ${(err as Error).message}`);
    }
  }
}

