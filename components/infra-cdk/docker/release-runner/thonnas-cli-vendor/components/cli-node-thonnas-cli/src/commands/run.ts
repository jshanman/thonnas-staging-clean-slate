import { spawn } from 'child_process';
import * as fs from 'fs-extra';
import * as path from 'path';
import chalk from 'chalk';
import { CommandBase } from '../lib/command-base';
import { Logger } from '../lib/logger';
import { RunCommandOptions, ThonnasPackage } from '../lib/types';
import { findThonnasProjectRoot } from '../lib/thonnas-project-root';
import { discoverComponents, discoverAll } from '../lib/discovery';
import { discardNewReservations, mergeThonnasScriptChildEnv } from '../lib/thonnas-script-env';

/** Single run target: a thonnas-package.json location and its working directory for the script. */
interface RunTarget {
  packagePath: string;
  cwd: string;
  label: string;
}

/**
 * Run command - Execute scripts defined in thonnas-package.json (root, lib, component, or module)
 */
export class RunCommand extends CommandBase {
  private readonly transactionId: string;

  // @intent Track command options for logging and script listing
  constructor(private readonly commandOptions: RunCommandOptions = {}) {
    super(commandOptions);
    this.transactionId = `run-${Date.now()}`;
  }

  getCommandName(): string {
    return 'run';
  }

  getTransactionId(): string {
    return this.transactionId;
  }

  /**
   * Execute a script from thonnas-package.json
   * @param scriptName Name of script to run (undefined = list scripts)
   * @param args Arguments to pass to script
   * @param options Command options
   */
  // @intent Execute npm-like scripts with env propagation; default discovers all packages; --component/--module/--lib scope
  async execute(
    scriptName?: string,
    args: string[] = [],
    options: RunCommandOptions = {},
  ): Promise<void> {
    const mergedOptions: RunCommandOptions = {
      ...this.commandOptions,
      ...options,
    };

    try {
      await this.runPreflightChecks({
        requiresGitRepo: false,
        requiresCleanGit: false,
        requiresLock: false,
        checkNodeVersion: true,
      });

      if (mergedOptions.module && !mergedOptions.component) {
        throw new Error('--module requires --component. Example: thonnas run test --component api-nest --module tm-health');
      }
      if (mergedOptions.lib && (mergedOptions.component || mergedOptions.module)) {
        throw new Error('--lib cannot be combined with --component or --module');
      }

      const runAllPackages = !mergedOptions.component && !mergedOptions.lib;
      const targets = await this.resolveTargets(mergedOptions);
      if (targets.length === 0) {
        throw new Error(
          'thonnas-package.json not found. Run `thonnas init` first or use --component from project root.',
        );
      }

      const pkgPath = targets[0].packagePath;
      const pkg = (await fs.readJson(pkgPath)) as ThonnasPackage;
      const scripts = pkg.scripts || {};

      if (Object.keys(scripts).length === 0 && targets.length === 1) {
        Logger.warn('No scripts defined in thonnas-package.json');
        Logger.info('Add scripts to thonnas-package.json:');
        Logger.info('');
        Logger.info('  {');
        Logger.info('    "scripts": {');
        Logger.info('      "start": "docker-compose up",');
        Logger.info('      "test": "npm run test:api && npm run test:web"');
        Logger.info('    }');
        Logger.info('  }');
        return;
      }

      if (!scriptName || mergedOptions.list) {
        if (runAllPackages) {
          await this.listScriptsFromAllTargets(targets, scriptName ?? null);
        } else {
          this.listScripts(scripts);
        }
        return;
      }

      const projectRoot = findThonnasProjectRoot(process.cwd());

      const toRun = runAllPackages
        ? await this.filterTargetsWithScript(targets, scriptName)
        : [targets[0]];

      if (runAllPackages && toRun.length === 0) {
        Logger.warn(`No script named "${scriptName}" was found in any thonnas-package.json under this project.`);
        Logger.info(
          'Run thonnas run --list to see scripts per package, or use --component <name> or --lib <key> to run from one package.',
        );
        return;
      }

      if (!runAllPackages && !scripts[scriptName]) {
        Logger.error(`Script "${scriptName}" not found in this package`);
        Logger.info('');
        Logger.info('Available scripts:');
        Object.keys(scripts).forEach((name) => {
          Logger.info(`  ${chalk.cyan(name)}`);
        });
        throw new Error(`Script "${scriptName}" not found`);
      }

      for (const target of toRun) {
        const pkgForTarget = (await fs.readJson(target.packagePath)) as ThonnasPackage;
        const command = pkgForTarget.scripts?.[scriptName];
        if (!command) continue;
        const runLabel = toRun.length > 1 ? `[${target.label}] ` : '';
        Logger.verbose(`${runLabel}Executing script: ${scriptName}`);
        Logger.verbose(`${runLabel}Command: ${command}`);
        if (toRun.length > 1) {
          Logger.info(`Running ${scriptName} in ${target.label}...`);
        }
        const exitCode = await this.executeScript(command, args, {
          cwd: target.cwd,
          projectRoot,
        });
        if (exitCode !== 0) {
          // process.exit would skip any later cleanup, so take back the ports this run just reserved first
          await discardNewReservations(projectRoot);
          process.exit(exitCode);
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      Logger.error(message);
      throw error;
    }
  }

  /** Resolve run targets: --lib, --component [--module], or root + libs + components + modules. */
  private async resolveTargets(options: RunCommandOptions): Promise<RunTarget[]> {
    if (options.lib) {
      return this.resolveLibTarget(options.lib);
    }
    if (options.component) {
      return this.resolveComponentOrModuleTarget(options.component, options.module);
    }
    return this.resolveAllTargets();
  }

  /** Return targets that define scriptName (async read per package). */
  private async filterTargetsWithScript(targets: RunTarget[], scriptName: string): Promise<RunTarget[]> {
    const out: RunTarget[] = [];
    for (const t of targets) {
      if (await this.targetHasScript(t, scriptName)) {
        out.push(t);
      }
    }
    return out;
  }

  /** Discover all thonnas-package.json locations (root + libs + components + modules). */
  private async resolveAllTargets(): Promise<RunTarget[]> {
    const projectRoot = findThonnasProjectRoot(process.cwd());
    const rootPkg = path.join(projectRoot, 'thonnas-package.json');
    const targets: RunTarget[] = [];
    if (await fs.pathExists(rootPkg)) {
      targets.push({ packagePath: rootPkg, cwd: projectRoot, label: 'root' });
    }
    const { components, modules, libs } = await discoverAll(projectRoot);
    const sortedLibs = [...libs].sort((a, b) => {
      const aKey = a.key || path.basename(a.path);
      const bKey = b.key || path.basename(b.path);
      return aKey.localeCompare(bKey);
    });
    for (const lib of sortedLibs) {
      targets.push({ packagePath: lib.packagePath, cwd: lib.path, label: lib.key });
    }
    for (const c of components) {
      targets.push({ packagePath: c.packagePath, cwd: c.path, label: c.name });
    }
    for (const m of modules) {
      targets.push({
        packagePath: m.packagePath,
        cwd: m.path,
        label: `${m.parentComponent}/${m.name}`,
      });
    }
    return targets;
  }

  /**
   * Resolve a single installed lib under .thonnas/libs
   * @intent Target one lib package for thonnas run --lib
   */
  private async resolveLibTarget(libKey: string): Promise<RunTarget[]> {
    const projectRoot = findThonnasProjectRoot(process.cwd());
    const { libs } = await discoverAll(projectRoot);
    const lib = libs.find(
      (item) =>
        item.key === libKey ||
        path.basename(item.path) === libKey ||
        RunCommand.nameWithoutScope(item.name) === libKey,
    );
    if (!lib) {
      const names = libs.map((item) => item.key).join(', ') || '(none)';
      throw new Error(`Lib "${libKey}" not found. Available: ${names}`);
    }
    return [{ packagePath: lib.packagePath, cwd: lib.path, label: lib.key }];
  }

  /** Name without @scope/ prefix (e.g. @thonnas/architecture-thonnas -> architecture-thonnas) for matching. */
  private static nameWithoutScope(name: string): string {
    const slash = name.indexOf('/');
    return slash >= 0 ? name.slice(slash + 1) : name;
  }

  /** Resolve a single target for --component [--module]. */
  private async resolveComponentOrModuleTarget(componentName: string, moduleName?: string): Promise<RunTarget[]> {
    const projectRoot = findThonnasProjectRoot(process.cwd());
    const componentsDir = path.join(projectRoot, 'components');
    if (!(await fs.pathExists(componentsDir))) {
      throw new Error(`No components directory at ${componentsDir}. Run from project root.`);
    }
    const components = await discoverComponents(projectRoot);
    const comp = components.find(
      (c) =>
        c.name === componentName ||
        path.basename(c.path) === componentName ||
        RunCommand.nameWithoutScope(c.name) === componentName,
    );
    if (!comp) {
      const names = components.map((c) => c.name).join(', ') || '(none)';
      const hint =
        `Component "${componentName}" not found. Available: ${names}. ` +
        `If components/${componentName} exists, ensure it has thonnas-package.json with "thonnas": { "package_type": "component" } and "name" in @scope/name format (e.g. @thonnas/architecture-thonnas). Run with --debug to see parse errors.`;
      throw new Error(hint);
    }
    if (moduleName) {
      const { discoverModules } = await import('../lib/discovery');
      const mods = await discoverModules(comp);
      const mod = mods.find(
        (m) =>
          m.name === moduleName ||
          path.basename(m.path) === moduleName ||
          RunCommand.nameWithoutScope(m.name) === moduleName,
      );
      if (!mod) {
        const names = mods.map((m) => m.name).join(', ') || '(none)';
        throw new Error(`Module "${moduleName}" not found in component "${componentName}". Available: ${names}`);
      }
      return [{
        packagePath: mod.packagePath,
        cwd: mod.path,
        label: `${comp.name}/${mod.name}`,
      }];
    }
    return [{
      packagePath: comp.packagePath,
      cwd: comp.path,
      label: comp.name,
    }];
  }

  private async targetHasScript(target: RunTarget, scriptName: string): Promise<boolean> {
    const pkg = (await fs.readJson(target.packagePath)) as ThonnasPackage;
    return typeof pkg.scripts?.[scriptName] === 'string';
  }

  private async listScriptsFromAllTargets(targets: RunTarget[], filterScript: string | null): Promise<void> {
    let anySection = false;
    for (const target of targets) {
      const pkg = (await fs.readJson(target.packagePath)) as ThonnasPackage;
      const scripts = pkg.scripts || {};
      if (Object.keys(scripts).length === 0) continue;
      if (filterScript && !scripts[filterScript]) continue;
      anySection = true;
      Logger.info(`\n${chalk.bold(target.label)}:`);
      this.listScripts(scripts);
    }
    if (!anySection) {
      if (filterScript) {
        Logger.warn(`No package defines script "${filterScript}".`);
        Logger.info(
          'Run thonnas run --list without a script name to list all scripts, or use --component <name> for one package.',
        );
      } else {
        Logger.warn('No scripts defined in any discovered thonnas-package.json.');
      }
    }
  }

  /**
   * List all available scripts
   */
  // @intent Provide formatted script listing similar to npm
  private listScripts(scripts: Record<string, string>): void {
    Logger.info('Available scripts:');
    Logger.info('');

    const maxNameLength = Math.max(...Object.keys(scripts).map((name) => name.length));

    Object.entries(scripts).forEach(([name, command]) => {
      const padding = ' '.repeat(Math.max(0, maxNameLength - name.length + 2));
      Logger.info(`  ${chalk.cyan(name)}${padding}${chalk.dim(command)}`);
    });
  }

  /**
   * Execute script command in shell
   * @param command Script command to execute
   * @param args Additional arguments
   * @param options Optional cwd and projectRoot (for mergeThonnasScriptChildEnv)
   * @returns Exit code
   */
  // @intent Spawn shell process with project-aware environment variables
  private async executeScript(
    command: string,
    args: string[],
    options: { cwd?: string; projectRoot?: string } = {},
  ): Promise<number> {
    const cwd = options.cwd ?? process.cwd();
    const projectRoot = options.projectRoot ?? cwd;
    const configEnv = process.env.THONNAS_ENV ?? 'development';
    const env = await mergeThonnasScriptChildEnv(projectRoot, { configEnv, instance: 'allocate' });
    return new Promise((resolve) => {
      const extraArgs = args.length > 0 ? ` ${args.join(' ')}` : '';
      const fullCommand = `${command}${extraArgs}`;

      const shell = process.platform === 'win32' ? 'cmd.exe' : '/bin/bash';
      const shellFlag = process.platform === 'win32' ? '/c' : '-c';

      const child = spawn(shell, [shellFlag, fullCommand], {
        cwd,
        env,
        stdio: 'inherit',
      });

      child.on('error', (err) => {
        Logger.error(`Failed to execute script: ${err.message}`);
        resolve(1);
      });

      child.on('exit', (code) => {
        resolve(code ?? 0);
      });
    });
  }
}



