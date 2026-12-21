/**
 * Init command - Initialize a new Thonnas project
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { CommandBase } from '../lib/command-base';
import { Logger } from '../lib/logger';
import { OutputFormatter } from '../lib/output-formatter';
import { setDidEmitJson } from '../lib/cli-output-options';
import { ConfigManager } from '../lib/config-manager';
import { GitValidator } from '../lib/git-validator';
import { TemplateLoader } from '../lib/template-loader';
import { InitOptions } from '../lib/types';
import { ensureDefaultThonnasGitignored } from '../lib/thonnas-gitignore';
import { getLibsDir } from '../lib/thonnas-paths';
import {
  resolveInitProviderKey,
  runAiProviderBootstrap,
} from '../lib/ai-provider-host';

export class InitCommand extends CommandBase {
  private commandOptions: InitOptions;
  private transactionId: string;

  constructor(options: InitOptions) {
    super(options);
    this.commandOptions = options;
    this.transactionId = `init-${Date.now()}`;
  }

  getCommandName(): string {
    return 'init';
  }

  getTransactionId(): string {
    return this.transactionId;
  }

  async execute(): Promise<void> {
    try {
      // IMPORTANT: Init has special git validation requirements
      // We must be at git root OR in a gitignored folder with its own git
      // So we SKIP the standard preflight git check and do our own validation
      
      // Step 1: Acquire lock and check Node version (but skip standard git check)
      await this.runPreflightChecks({
        requiresGitRepo: false, // Skip standard git check - we'll do custom validation
        requiresCleanGit: false, // Init creates new files by design
        requiresLock: true,
        checkNodeVersion: true,
      });
      
      // Step 2: Custom git validation for init
      // This ensures we're either:
      // - At git repository root, OR
      // - In a gitignored folder that requires running 'git init' first (will fail with helpful message)
      if (!this.commandOptions.force) {
        GitValidator.ensureValidInitLocation();
        Logger.verbose('✓ Git location validation passed');
      }

      if (!this.options.quiet) Logger.info('Initializing Thonnas project...\n');

      // Check if already initialized
      if (await this.isAlreadyInitialized()) {
        if (!this.commandOptions.force) {
          throw new Error(
            'Project already initialized. Use --force to reinitialize.\n' +
            `  thonnas-package.json: ${path.join(process.cwd(), 'thonnas-package.json')}\n` +
            `  .thonnas directory: ${path.join(process.cwd(), '.thonnas')}`
          );
        }
        if (!this.options.quiet) Logger.info('Reinitializing project (--force flag detected)\n');
      }

      // Determine template to use
      const templateName = this.commandOptions.minimal 
        ? 'minimal' 
        : (this.commandOptions.template || 'default');

      Logger.verbose(`Using template: ${templateName}`);

      // Load template
      const template = await TemplateLoader.loadTemplate(templateName);

      // Get project name (from directory name)
      const projectName = path.basename(process.cwd());

      // Parse template with variables
      const parsedTemplate = TemplateLoader.parseTemplate(
        JSON.stringify(template),
        { PROJECT_NAME: projectName }
      );

      // Apply --only flag (replaces dependencies)
      // Initialize dependencies if not present
      if (!parsedTemplate.dependencies) {
        parsedTemplate.dependencies = {};
      }

      // Apply --only flag (replaces default dependencies)
      if (this.commandOptions.only && this.commandOptions.only.length > 0) {
        Logger.verbose(`Replacing dependencies with --only packages: ${this.commandOptions.only.join(', ')}`);
        parsedTemplate.dependencies = {};
        for (const dep of this.commandOptions.only) {
          const { name, version } = this.parseDependencyString(dep);
          parsedTemplate.dependencies[name] = version;
        }
      }

      // Apply --add flag (appends to dependencies)
      if (this.commandOptions.add && this.commandOptions.add.length > 0) {
        Logger.verbose(`Adding packages with --add: ${this.commandOptions.add.join(', ')}`);
        for (const dep of this.commandOptions.add) {
          const { name, version } = this.parseDependencyString(dep);
          parsedTemplate.dependencies[name] = version;
        }
      }

      // Validate dependencies format
      this.validateDependencies(parsedTemplate.dependencies);

      // @intent Set root package_type so config-thonnas generator script finds project root
      parsedTemplate.thonnas = { ...parsedTemplate.thonnas, package_type: 'project' };

      // @intent root_domain is a single committed project fact (which hosted zone this project
      // owns) -- config resolve/infra apply hard-require it for any non-development env. Setting
      // it here, once, avoids the far more common failure mode of discovering the requirement only
      // after a staging/production resolve fails.
      const rootDomain = this.commandOptions.rootDomain?.trim();
      if (rootDomain) {
        parsedTemplate.thonnas.root_domain = rootDomain;
      } else if (!this.options.quiet) {
        Logger.warn(
          'No --root-domain provided. This is fine for local development, but "thonnas config ' +
            'resolve"/"thonnas infra apply" will fail for staging/production until ' +
            '"thonnas.root_domain" is set in thonnas-package.json.',
        );
      }

      // Create .thonnas/ directory structure
      await this.createDirectoryStructure();

      // Create project/preferences/thonnas-cli.json (CLI default preferences)
      await this.createPreferencesJson();

      // Update .gitignore
      const didUpdateGitignore = await ensureDefaultThonnasGitignored(process.cwd());
      if (didUpdateGitignore && !this.options.quiet) Logger.info('✓ Updated .gitignore');

      // Write thonnas-package.json
      await fs.writeJson('thonnas-package.json', parsedTemplate, { spaces: 2 });
      if (!this.options.quiet) Logger.info('✓ Created thonnas-package.json');

      // @intent Bootstrap host AI provider (interactive, --ai-provider-lib, or --input)
      const providerKey = await resolveInitProviderKey({
        aiProviderLib: this.commandOptions.aiProviderLib,
        inputFile: this.commandOptions.inputFile,
        ni: this.commandOptions.ni,
        yes: this.options.yes,
      });
      if (providerKey) {
        await runAiProviderBootstrap({
          projectRoot: process.cwd(),
          providerKey,
          inputFile: this.commandOptions.inputFile,
          ni: this.commandOptions.ni,
          quiet: this.options.quiet,
          json: this.options.json,
          yesInstallTools: this.options.yesInstallTools,
        });
      }

      // @intent Structured JSON output for non-interactive consumers (AC-PM-1.1, L-64 single block)
      if (this.options.json) {
        setDidEmitJson();
        console.log(JSON.stringify({
          ok: true,
          project: projectName,
          template: templateName,
          dependencies: Object.keys(parsedTemplate.dependencies || {}).length,
          path: process.cwd(),
        }));
        return;
      }

      OutputFormatter.success('✅ Thonnas project initialized successfully!', {
        thonnas_dir: path.join(process.cwd(), '.thonnas'),
        preferences_file: path.join(process.cwd(), 'project', 'preferences', 'thonnas-cli.json'),
        package_file: path.join(process.cwd(), 'thonnas-package.json'),
        dependencies_count: Object.keys(parsedTemplate.dependencies || {}).length,
      });

      if (!this.options.quiet) {
        Logger.info('');
        Logger.info('Next steps:');
        Logger.info('  1. Run `thonnas install` to install dependencies');
        Logger.info('  2. Review thonnas-package.json to customize dependencies');
        Logger.info('  3. Run `thonnas component list` to see available components');
      }

    } catch (error) {
      // Don't log error here - let the top-level CLI handler display it
      // This prevents duplicate error messages
      throw error;
    } finally {
      await this.cleanup();
    }
  }

  /**
   * Check if project is already initialized
   * A project is considered initialized if BOTH the package file AND directory structure exist
   * (Lock file may create .thonnas/ before init completes, so we need both to be sure)
   */
  private async isAlreadyInitialized(): Promise<boolean> {
    const thonnasDir = path.join(process.cwd(), '.thonnas');
    const packageFile = path.join(process.cwd(), 'thonnas-package.json');

    // Check for thonnas-package.json as the definitive indicator of initialization
    // The .thonnas/ directory may exist from lock file creation
    return await fs.pathExists(packageFile);
  }

  /**
   * Parse dependency string like "@thonnas/api-nest@^1.0.0" into name and version
   * @param dep Dependency string
   * @returns Object with name and version
   */
  private parseDependencyString(dep: string): { name: string; version: string } {
    const lastAtIndex = dep.lastIndexOf('@');
    if (lastAtIndex <= 0) {
      throw new Error(
        `Invalid dependency format: "${dep}". ` +
          `Expected format: @scope/name@version (e.g., @thonnas/api-nest@^1.0.0)`
      );
    }

    const name = dep.substring(0, lastAtIndex);
    const version = dep.substring(lastAtIndex + 1);

    return { name, version };
  }

  /**
   * Validate dependencies format
   * @param dependencies Record of dependency name to version
   * @throws Error if any dependency has invalid format
   */
  private validateDependencies(dependencies: Record<string, string>): void {
    const validVersionPattern = /^[\^~]?[\d.]+(-[\w.]+)?$/;

    for (const [name, version] of Object.entries(dependencies)) {
      if (!validVersionPattern.test(version)) {
        throw new Error(
          `Invalid version format for "${name}": "${version}". ` +
            `Expected format: ^1.0.0, ~2.3.4, or 1.2.3`
        );
      }
    }

    Logger.verbose(`Validated ${Object.keys(dependencies).length} dependencies`);
  }

  /**
   * Create .thonnas and project/preferences directory structure
   */
  private async createDirectoryStructure(): Promise<void> {
    const baseDir = path.join(process.cwd(), '.thonnas');
    const projectPrefsDir = path.join(process.cwd(), 'project', 'preferences');

    const directories = [
      baseDir,
      path.join(baseDir, 'packages'), // Installed packages cache
      path.join(baseDir, 'workspace'), // Temp workspace for operations
      path.join(baseDir, 'cache'), // Package metadata cache
      getLibsDir(process.cwd()), // Reusable support/tooling/content libs
      path.join(baseDir, 'transactions'), // Transaction logs
      path.join(baseDir, 'backups'), // File backups for rollback
      path.join(baseDir, 'cli-workspaces'), // CLI session workspaces
      projectPrefsDir, // project/preferences (CLI and component/module preferences)
    ];

    for (const dir of directories) {
      await fs.ensureDir(dir);
      Logger.verbose(`Created directory: ${dir}`);
    }

    // @intent Create empty install manifest so it exists from first init
    const manifestPath = path.join(baseDir, 'installed-packages.json');
    if (!(await fs.pathExists(manifestPath))) {
      await fs.writeJSON(manifestPath, { version: '1.0', packages: {} }, { spaces: 2 });
      Logger.verbose(`Created ${manifestPath}`);
      if (!this.options.quiet) Logger.info('✓ Created .thonnas/installed-packages.json');
    }

    if (!this.options.quiet) Logger.info('✓ Created .thonnas directory structure');
  }

  /**
   * Create project/preferences/thonnas-cli.json with defaults
   */
  private async createPreferencesJson(): Promise<void> {
    try {
      // Load default preferences and save them (creates project/preferences/thonnas-cli.json)
      const defaults = await ConfigManager.loadPreferences();
      await ConfigManager.savePreferences(defaults);
      Logger.verbose(`Preferences saved to: ${ConfigManager.getConfigFile()}`);
      if (!this.options.quiet) Logger.info('✓ Created project/preferences/thonnas-cli.json');
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      Logger.error(`Failed to create preferences.json: ${errorMessage}`);
      throw error;
    }
  }

}

