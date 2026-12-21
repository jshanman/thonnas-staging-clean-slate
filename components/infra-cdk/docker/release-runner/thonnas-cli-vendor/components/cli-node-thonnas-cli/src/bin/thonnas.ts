#!/usr/bin/env node

/**
 * Thonnas CLI - Main entry point
 */

import { Command } from 'commander';
import { Logger } from '../lib/logger';
import { OutputFormatter } from '../lib/output-formatter';
import { Environment } from '../lib/environment';
import { MIN_NODE_VERSION } from '../lib/min-node-version';
import { UpdateNotifier } from '../lib/update-notifier';
import { GlobalOptions, PackageType, RunCommandOptions } from '../lib/types';
import { RunCommand } from '../commands/run';
import {
  applyGlobalLogLevel,
  applyGlobalOutputOptions,
  getDidEmitJson,
} from '../lib/cli-output-options';
import { findThonnasProjectRoot } from '../lib/thonnas-project-root';
import { preprocessArgvForInfraProviderArgs } from '../lib/infra-provider-prefixed-args';
import { parseStrategyFilter } from '../lib/infra-bootstrap';

// @intent Normalize Commander optional string opts ([arg]); bare flag yields true — treat as unset
function optionalCliString(value: unknown): string | undefined {
  if (value === true || value === undefined || value === null) return undefined;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

// @intent Parse discover --type filters while preserving legacy defaults
function parseDiscoverPackageTypes(value: string | undefined): PackageType[] | undefined {
  if (!value) return undefined;
  const rawTypes = value
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  if (rawTypes.length === 0) return undefined;
  if (rawTypes.includes('all')) return ['component', 'module', 'lib'];

  const validTypes = new Set<PackageType>(['component', 'module', 'lib']);
  const packageTypes: PackageType[] = [];
  for (const rawType of rawTypes) {
    if (!validTypes.has(rawType as PackageType)) {
      throw new Error(`Invalid discover package type "${rawType}". Use component, module, lib, or all.`);
    }
    packageTypes.push(rawType as PackageType);
  }
  return [...new Set(packageTypes)];
}

// Main async function
async function main(): Promise<void> {
  try {
    // Load package.json for version
    const version = await UpdateNotifier.getCurrentVersion();
    const packageName = await UpdateNotifier.getPackageName();

    // Create CLI program
    const program = new Command();

    program
      .name('thonnas')
      .description('Thonnas CLI - Package manager for components, modules, and libs')
      // @intent Reserve -v for --verbose; version uses Commander default -V/--version at root only
      .version(version, '-V, --version', 'Output the current version')
      .helpOption('-h, --help', 'Display help for command')
      .usage('[options] <command> [args]')
      .addHelpText('after', '\nPackage types:\n  component  Installable project/runtime code under components/\n  module     Cross-component feature code installed into compatible components\n  lib        Reusable support/tooling/content package under .thonnas/libs/\n\nAI workflow sync:\n  thonnas ai sync        Generate AGENTS.md, Cursor rules, commands, subagents, and skills from installed packages\n  thonnas rulesync generate --targets agentsmd,cursor  Advanced embedded rulesync compatibility path\n\nExamples:\n  thonnas init --template=minimal --yes\n  thonnas install --yes\n  thonnas install @thonnas/sdk-thonnas\n  thonnas ai sync\n  thonnas component pack ./my-component\n  thonnas publish dist/my-component-1.0.0.tgz --yes\n');

    // Global options
    program
      .option('-v, --verbose', 'Enable verbose logging')
      .option(
        '--debug',
        'Enable debug logging (also writes AI request/response trails under .thonnas/tmp/ai-debug/)',
      )
      .option('--quiet', 'Suppress non-essential output')
      .option('--json', 'Output in JSON format')
      .option('--dry-run', 'Simulate actions without making changes')
      .option('-y, --yes', 'Skip confirmation prompts')
      .option('--force', 'Force operation, skip safety checks')
      .option('--use-local-packages [path]', 'Use local packages: --use-local-packages (default path) or --use-local-packages=<path>')
      .option('--ai-provider <provider>', 'AI provider for smart patch merging (e.g., cursor-sonnet, ollama-codellama:7b). Use "inline" to defer un-appliable patches to host-AI prompts under .thonnas/tmp/install-inline/ instead of a live merge.')
      .option(
        '--patch-merge-verify-max-retries <n>',
        'Max post-AI-merge verify retries when component manifest defines ai_patch_merge_verify (default 5)',
      )
      .option(
        '--patch-merge-verify-timeout-secs <n>',
        'Max wall-clock seconds for each post-merge verify command (default 120)',
      )
      .option(
        '--skip-ai-validation',
        'Skip Tier 4 AI validation after host merge (faster/cheaper, less reliable)',
      )
      .option(
        '--yes-install-tools',
        'Skip prerequisite install confirm during init (never runs under --ni or --json)',
      );

    // @intent Apply --debug/--verbose/--quiet before actions (post-parse is too late)
    program.hook('preAction', () => {
      applyGlobalLogLevel(program.opts<GlobalOptions>());
    });

    // Helper function to collect repeatable options
    const collect = (value: string, previous: string[]) => {
      return previous.concat([value]);
    };

    // @intent Capture script arguments passed before/after "--" delimiter
    const gatherScriptArgs = (rawArgs: string[] = []): string[] => {
      const args = [...rawArgs];
      const doubleDashIndex = process.argv.indexOf('--');
      if (doubleDashIndex !== -1) {
        args.push(...process.argv.slice(doubleDashIndex + 1));
      }
      return args;
    };

    // @intent Emit single JSON error when --json; skip if command already emitted JSON (L-64)
    const handleCommandError = (err: any, message: string): never => {
      const opts = program.opts<GlobalOptions>();
      applyGlobalOutputOptions(opts);
      const code = err?.exitCode ?? (err?.name === 'ModeError' ? 2 : 1);
      if (opts.json) {
        if (getDidEmitJson()) process.exit(code);
        console.error(JSON.stringify({ ok: false, error: err?.message ?? String(err), code }));
        process.exit(code);
      }
      OutputFormatter.error(message, err);
      process.exit(code);
    };

    // @intent Augment parsed opts with projectRoot so every command gets the same root as infra/config-thonnas
    const getGlobalOpts = (): GlobalOptions => {
      const opts = program.opts<
        GlobalOptions & {
          patchMergeVerifyMaxRetries?: string;
          patchMergeVerifyTimeoutSecs?: string;
        }
      >();
      const parsedRetries =
        opts.patchMergeVerifyMaxRetries !== undefined && opts.patchMergeVerifyMaxRetries !== ''
          ? Number(opts.patchMergeVerifyMaxRetries)
          : undefined;
      const parsedTimeout =
        opts.patchMergeVerifyTimeoutSecs !== undefined && opts.patchMergeVerifyTimeoutSecs !== ''
          ? Number(opts.patchMergeVerifyTimeoutSecs)
          : undefined;
      return {
        ...opts,
        patchMergeVerifyMaxRetries:
          parsedRetries !== undefined && !Number.isNaN(parsedRetries) ? parsedRetries : undefined,
        patchMergeVerifyTimeoutSecs:
          parsedTimeout !== undefined && !Number.isNaN(parsedTimeout) ? parsedTimeout : undefined,
        skipAiValidation: Boolean(opts.skipAiValidation),
        yesInstallTools: Boolean((opts as GlobalOptions & { yesInstallTools?: boolean }).yesInstallTools),
        projectRoot: findThonnasProjectRoot(process.cwd()),
      };
    };

    // Init command
    program
      .command('init')
      .description('Initialize a new Thonnas project')
      .option('--template <name>', 'Use a template (default, minimal, fullstack, fullstack-web, api-only, or custom path)', 'default')
      .option('--add <package@version>', 'Add package to default dependencies (repeatable)', collect, [])
      .option('--only <package@version>', 'Replace default dependencies with specified packages (repeatable)', collect, [])
      .option('--minimal', 'Initialize with no default dependencies (shortcut for --template minimal)')
      .option('--ni', 'Non-interactive: do not prompt for default AI provider; skip AI unless deps include ai-llm-*')
      .option('--input <file>', 'JSON file with pre-seeded AI provider secrets (env -> component -> secret)')
      .option('--ai-provider-lib <key>', 'Bootstrap a host AI provider lib at init (e.g. ai-provider-ollama)')
      .option('--profile <type>', 'Prompter profile: vibe or tech (legacy)', 'tech')
      .option('--lifecycle-stage <stage>', 'Lifecycle stage: dev, beta, release-candidate, production (legacy)', 'dev')
      .option('--root-domain <domain>', 'Root domain this project owns (written to thonnas-package.json thonnas.root_domain). Required before config resolve/infra apply will work for any non-development env.')
      .action(async (options) => {
        try {
          const { InitCommand } = await import('../commands/init');
          const globalOpts = program.opts<GlobalOptions>();
          const initCmd = new InitCommand({
            ...globalOpts,
            template: options.template,
            add: options.add,
            only: options.only,
            minimal: options.minimal,
            ni: options.ni,
            inputFile: optionalCliString(options.input),
            aiProviderLib: optionalCliString(options.aiProviderLib),
            profile: options.profile,
            lifecycleStage: options.lifecycleStage,
            rootDomain: optionalCliString(options.rootDomain),
          });
          await initCmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Init command failed');
        }
      });

    // Install command — supports `thonnas install` (all deps) and variadic package args
    program
      .command('install [packages...]')
      .alias('i')
      .description('Install dependencies from thonnas-package.json, or install a component, module, or lib')
      .option('--input <file>', 'JSON file with pre-seeded AI provider secrets (env -> component -> secret)')
      .option('--replace-dev-link', 'Replace a recorded lib dest-link with a published copy')
      .action(async (packageArgs: string[] = [], options) => {
        try {
          const globalOpts = getGlobalOpts();

          const { InstallCommand } = await import('../commands/install');
          // @intent Treat package args as an alternate root dependency list for the aggregate install engine
          const installCmd = new InstallCommand({
            ...globalOpts,
            packageArgs,
            inputFile: optionalCliString(options.input),
            replaceDevLink: Boolean(options.replaceDevLink),
          });
          await installCmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Install command failed');
        }
      })
      .addHelpText('after', `
Global Options (available for this command):
  -y, --yes                       Skip confirmation prompts (auto-select first option for one-of dependencies)
  --use-local-packages [path]     Use local packages instead of registry (default: .thonnas/packages/mocks/@thonnas)
  --ai-provider <provider>        AI provider for smart patch merging (default: env THONNAS_AI_PROVIDER). Use "inline" to defer un-appliable patches to host-AI prompts under .thonnas/tmp/install-inline/.
  -v, --verbose                   Enable verbose logging
  --debug                         Enable debug logging
  --quiet                         Suppress non-essential output
  --json                          Output in JSON format
  --dry-run                       Simulate actions without making changes
  --force                         Force operation, skip safety checks

Examples:
  # Install dependencies with prompts for one-of choices
  $ thonnas install

  # Auto-select first option for one-of dependencies (non-interactive)
  $ thonnas install --yes

  # Use local packages for testing
  $ thonnas install --use-local-packages

  # Use local packages from custom path
  $ thonnas install --use-local-packages=/path/to/packages

  # Install a reusable lib under .thonnas/libs/{key}
  $ thonnas install @thonnas/sdk-thonnas

  # Install multiple packages in the order provided
  $ thonnas install @thonnas/api-nest @thonnas/web-angular @thonnas/tm-user
`);

    // List command - all components, modules, and libs with versions (JSON)
    program
      .command('list')
      .alias('ls')
      .description('List all installed components, modules, and libs with versions (JSON)')
      .action(async () => {
        try {
          const { ListCommand } = await import('../commands/list');
          const globalOpts = program.opts<GlobalOptions>();
          const listCmd = new ListCommand(globalOpts);
          await listCmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'List command failed');
        }
      });

    // Discover command - find paths where a filename exists (component roots + module_path dirs)
    program
      .command('discover <filename>')
      .description('Find all paths where <filename> exists in components, modules, and optionally libs')
      .option('--json', 'Output as JSON array')
      .option('--type <types>', 'Package types to scan: component,module,lib,all (default: component,module)')
      .option('--with-validation', 'Validate each file (thonnas-ai.json uses embedded schema; else use --schema)')
      .option('--schema <path>', 'Path to JSON schema when validating a filename that has no embedded schema')
      .option('--reset-cache', 'Force re-discovery and refresh cache')
      .action(async (filename: string, discoverOpts: { json?: boolean; type?: string; withValidation?: boolean; schema?: string; resetCache?: boolean }) => {
        try {
          const { DiscoverCommand } = await import('../commands/discover');
          const globalOpts = getGlobalOpts();
          const cmd = new DiscoverCommand(globalOpts, filename, {
            withValidation: discoverOpts.withValidation,
            schemaPath: discoverOpts.schema,
            resetCache: discoverOpts.resetCache,
            packageTypes: parseDiscoverPackageTypes(discoverOpts.type),
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Discover command failed');
        }
      });

    const aiCmd = program
      .command('ai')
      .description('Manage Thonnas-native AI workflow files');

    aiCmd
      .command('sync')
      .description('Generate AI rules, commands, subagents, and skills from installed Thonnas packages')
      .option('--profile <profile>', 'Generation profile: project, publisher, component, or module', 'project')
      .option('--target <target>', 'Single rulesync target, e.g. agentsmd')
      .option('--targets <targets>', 'Comma-separated rulesync targets, e.g. agentsmd,cursor')
      .option('--keep-temp', 'Keep the temporary aggregated .rulesync workspace for debugging')
      .option('--check', 'Check whether generated files are up to date')
      .action(async (options: any) => {
        try {
          const { AiSyncCommand } = await import('../commands/ai/sync');
          const cmd = new AiSyncCommand(getGlobalOpts(), {
            profile: options.profile,
            target: options.target,
            targets: options.targets,
            keepTemp: options.keepTemp,
            check: options.check,
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'AI sync command failed');
        }
      });

    aiCmd
      .command('init')
      .description('Bootstrap host AI provider on an existing Thonnas project')
      .option('--ai-provider-lib <key>', 'Provider lib key (e.g. ai-provider-ollama)')
      .option('--input <file>', 'JSON file with ai_provider_lib and provider inputs')
      .option('--ni', 'Non-interactive: require --ai-provider-lib or --input ai_provider_lib')
      .action(async (options: any) => {
        try {
          const { AiInitCommand } = await import('../commands/ai/init');
          const cmd = new AiInitCommand(getGlobalOpts(), {
            aiProviderLib: optionalCliString(options.aiProviderLib),
            inputFile: optionalCliString(options.input),
            ni: options.ni,
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'AI init command failed');
        }
      });

    aiCmd
      .command('prompt [text]')
      .description('Run a prompt against the project AI provider, scoped to project rules')
      .option('--prompt <text>', 'Prompt text (alternative to the positional argument)')
      .option('--input <file>', 'Read the prompt text from a file')
      .option('--provider <key>', 'AI provider lib key (default: configured provider)')
      .option('--model <model>', 'Concrete model (default: via strategy / provider default)')
      .option('--strategy <name>', 'Named provider strategy to resolve a model')
      .action(async (text: string | undefined, options: any) => {
        try {
          const { AiPromptCommand } = await import('../commands/ai/prompt');
          const cmd = new AiPromptCommand(getGlobalOpts(), {
            text: optionalCliString(text),
            prompt: optionalCliString(options.prompt),
            inputFile: optionalCliString(options.input),
            provider: optionalCliString(options.provider),
            model: optionalCliString(options.model),
            strategy: optionalCliString(options.strategy),
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'AI prompt command failed');
        }
      });

    const rulesyncCmd = program
      .command('rulesync')
      .description('Advanced embedded rulesync compatibility commands');

    rulesyncCmd
      .command('generate')
      .description('Generate AI tool files using Thonnas package discovery and embedded rulesync')
      .option('--profile <profile>', 'Generation profile: project, publisher, component, or module', 'project')
      .option('--target <target>', 'Single rulesync target, e.g. agentsmd')
      .option('--targets <targets>', 'Comma-separated rulesync targets, e.g. agentsmd,cursor')
      .option('--keep-temp', 'Keep the temporary aggregated .rulesync workspace for debugging')
      .option('--check', 'Check whether generated files are up to date')
      .action(async (options: any) => {
        try {
          const { RulesyncGenerateCommand } = await import('../commands/rulesync/generate');
          const cmd = new RulesyncGenerateCommand(getGlobalOpts(), {
            profile: options.profile,
            target: options.target,
            targets: options.targets,
            keepTemp: options.keepTemp,
            check: options.check,
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Rulesync generate command failed');
        }
      });

    // Component commands (placeholders)
    const componentCmd = program
      .command('component')
      .alias('c')
      .description('Manage components');

    componentCmd
      .command('init <name>')
      .description('Initialize a new component scaffold (workspace mode)')
      .option('-y, --yes', 'Skip confirmation prompts')
      .option('--json', 'Output in JSON format')
      .option('-q, --quiet', 'Suppress non-error output')
      .action(async (name: string) => {
        try {
          const { ComponentInitCommand } = await import('../commands/component/init');
          const globalOpts = program.opts<GlobalOptions>();
          const cmd = new ComponentInitCommand(globalOpts, name);
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Component init command failed');
        }
      });

    componentCmd
      .command('validate [componentPath]')
      .description(
        'Scan a component for tm-* module contamination outside effective wiring paths. Use --strict for pre-publish (wiring files must also be clean).',
      )
      .option('--strict', 'Require wiring files to be free of tm-* references (post-extract Pass B)')
      .option('--json', 'Output in JSON format')
      .option('-q, --quiet', 'Suppress non-error output')
      .action(async (componentPath: string | undefined, validateOptions: any) => {
        try {
          const opts = typeof validateOptions?.opts === 'function' ? validateOptions.opts() : validateOptions;
          const globalOpts = program.opts<GlobalOptions>();
          const { ComponentValidateCommand } = await import('../commands/component/validate');
          const cmd = new ComponentValidateCommand(
            globalOpts,
            componentPath ?? '.',
            { strict: opts.strict === true },
          );
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Component validate command failed');
        }
      });

    componentCmd
      .command('extract <componentPath>')
      .description(
        'Extract a component to standalone dir (workspace mode). Discovers modules, removes wiring via AI, excludes module dirs. Pre-validates non-wiring tm-* contamination. Use global --verbose to log AI input/output.',
      )
      .requiredOption('--to <dir>', 'Target directory for extracted component')
      .option(
        '--ai-provider <provider>',
        'AI provider for module wiring removal (e.g. mock, ollama-codellama:7b, inline). Use inline to emit .thonnas/tmp/component-extract-inline/TASKS.md + prompts without calling an LLM.',
      )
      .option('-y, --yes', 'Skip confirmation prompts')
      .option('--json', 'Output in JSON format')
      .option('-q, --quiet', 'Suppress non-error output')
      .action(async (componentPath: string, extractOptions: any) => {
        try {
          const opts = typeof extractOptions?.opts === 'function' ? extractOptions.opts() : extractOptions;
          const globalOpts = program.opts<GlobalOptions>();
          const { ComponentExtractCommand } = await import('../commands/component/extract');
          const cmd = new ComponentExtractCommand(globalOpts, componentPath, {
            to: opts.to,
            aiProvider: opts.aiProvider ?? globalOpts.aiProvider,
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Component extract command failed');
        }
      });

    componentCmd
      .command('install <package>')
      .alias('i')
      .description('Install a component')
      .action(async (packageName) => {
        try {
          const { ComponentInstallCommand } = await import('../commands/component/install');
          const globalOpts = program.opts<GlobalOptions>();
          const installCmd = new ComponentInstallCommand(globalOpts, [packageName]);
          await installCmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Component install command failed');
        }
      });

    componentCmd
      .command('list')
      .alias('ls')
      .description('List installed components')
      .action(async () => {
        try {
          const { ComponentListCommand } = await import('../commands/component/list');
          const globalOpts = program.opts<GlobalOptions>();
          const listCmd = new ComponentListCommand(globalOpts);
          await listCmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Component list command failed');
        }
      });

    componentCmd
      .command('build <componentPath>')
      .description('Build component dist artifacts (workspace mode)')
      .option('-y, --yes', 'Skip confirmation prompts')
      .option('--json', 'Output in JSON format')
      .option('-q, --quiet', 'Suppress non-error output')
      .option(
        '--ai-provider <provider>',
        'AI provider for module removal (use "inline" to defer tm-module cleanup to host AI prompts under .thonnas/tmp/component-build-inline/)',
      )
      .option('--no-module-removal', 'Skip AI module removal')
      .option('--skip-validation', 'Skip component validation checks')
      .option('-e, --external-files <files...>', 'Additional external files to include')
      .option('--prev-version <path>', 'Path to previous component checkout; emit patches/update/ diffs without dropping the create-all set')
      .action(async (componentPath: string, buildOptions: any) => {
        try {
          const { ComponentBuildCommand } = await import('../commands/component/build');
          const globalOpts = program.opts<GlobalOptions>();
          const cmd = new ComponentBuildCommand(globalOpts, componentPath, {
            noModuleRemoval: buildOptions.moduleRemoval === false,
            aiProvider: buildOptions.aiProvider,
            externalFiles: buildOptions.externalFiles,
            skipValidation: buildOptions.skipValidation,
            prevVersion: buildOptions.prevVersion,
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Component build command failed');
        }
      });

    componentCmd
      .command('pack <componentPath>')
      .description('Pack component dist artifacts into .tgz tarball (workspace mode, no AI)')
      .option('-y, --yes', 'Skip confirmation prompts')
      .option('--skip-validation', 'Skip component quality gate validation')
      .option('--json', 'Output in JSON format')
      .option('-q, --quiet', 'Suppress non-error output')
      .action(async (componentPath: string, packOptions: any) => {
        try {
          const { ComponentPackCommand } = await import('../commands/component/pack');
          const globalOpts = program.opts<GlobalOptions>();
          const cmd = new ComponentPackCommand(globalOpts, componentPath, {
            yes: packOptions.yes,
            skipValidation: packOptions.skipValidation,
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Component pack command failed');
        }
      });

    componentCmd
      .command('dev-link')
      .description('Link a local component via git worktree (workspace mode). Creates worktree under ../worktrees.')
      .option('--component <name>', 'Component name (e.g. cli-node-thonnas-cli)')
      .option('--source <path>', 'Path to other repo root or to components/<name> inside it')
      .option('--list', 'List current dev-links')
      .option('--apply', 'Create all symlinks from .thonnas/dev-links.json')
      .option('--skip-gitignore', 'Do not update .gitignore')
      .option('-y, --yes', 'Skip confirmation prompts')
      .option('--json', 'Output in JSON format')
      .option('-q, --quiet', 'Suppress non-error output')
      .action(async (actionArg: any, maybeOpts?: any) => {
        try {
          // @intent Resolve options from Commander: nested subcommands may pass (command), (options), or (command, options)
          let opts = typeof actionArg?.opts === 'function' ? actionArg.opts() : actionArg;
          if (!opts || (opts.component === undefined && opts.source === undefined && !opts.list && !opts.apply)) {
            opts = maybeOpts || opts;
          }
          const { ComponentDevLinkCommand } = await import('../commands/component/dev-link');
          const globalOpts = program.opts<GlobalOptions>();
          const cmd = new ComponentDevLinkCommand(globalOpts, {
            component: opts?.component,
            source: opts?.source,
            list: opts?.list,
            apply: opts?.apply,
            skipGitignore: opts?.skipGitignore,
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Component dev-link command failed');
        }
      });

    componentCmd
      .command('dev-unlink')
      .description('Remove a dev-link (workspace mode)')
      .option('--component <name>', 'Component name to unlink')
      .option('--path <subfolder>', 'Subfolder that was linked (if stored config is missing)')
      .option('--skip-gitignore', 'Do not update .gitignore')
      .option('-y, --yes', 'Skip confirmation prompts')
      .option('--json', 'Output in JSON format')
      .option('-q, --quiet', 'Suppress non-error output')
      .action(async (actionArg: any, maybeOpts?: any) => {
        try {
          // @intent Resolve options from Commander: nested subcommands may pass (command), (options), or (command, options)
          let opts = typeof actionArg?.opts === 'function' ? actionArg.opts() : actionArg;
          if (!opts || opts.component === undefined) {
            opts = maybeOpts || opts;
          }
          const { ComponentDevUnlinkCommand } = await import('../commands/component/dev-unlink');
          const globalOpts = program.opts<GlobalOptions>();
          if (!opts?.component) {
            handleCommandError(new Error('--component <name> is required'), 'Component dev-unlink');
            return;
          }
          const cmd = new ComponentDevUnlinkCommand(globalOpts, {
            component: opts.component,
            path: opts.path,
            skipGitignore: opts.skipGitignore,
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Component dev-unlink command failed');
        }
      });

    componentCmd
      .command('dev-link-status')
      .description('List worktree dev-links with git status and merge state')
      .option('--component <name>', 'Show status for this component only')
      .option('--base <branch>', 'Base branch for merge-status (default: entry base_branch, else main)')
      .option('--json', 'Output in JSON format')
      .option('-q, --quiet', 'Suppress non-error output')
      .action(async (actionArg: any, maybeOpts?: any) => {
        try {
          let opts = typeof actionArg?.opts === 'function' ? actionArg.opts() : actionArg;
          if (!opts) opts = maybeOpts || opts;
          const { ComponentDevLinkStatusCommand } = await import('../commands/component/dev-link-status');
          const globalOpts = program.opts<GlobalOptions>();
          const cmd = new ComponentDevLinkStatusCommand(globalOpts, {
            component: opts?.component,
            base: opts?.base,
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Component dev-link-status command failed');
        }
      });

    // Module commands (placeholders)
    const moduleCmd = program
      .command('module')
      .alias('m')
      .description('Manage modules');

    moduleCmd
      .command('init <name>')
      .description('Initialize a new module scaffold (workspace mode)')
      .option('-y, --yes', 'Skip confirmation prompts')
      .option('--json', 'Output in JSON format')
      .option('-q, --quiet', 'Suppress non-error output')
      .action(async (name: string) => {
        try {
          const { ModuleInitCommand } = await import('../commands/module/init');
          const globalOpts = program.opts<GlobalOptions>();
          const cmd = new ModuleInitCommand(globalOpts, name);
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Module init command failed');
        }
      });

    moduleCmd
      .command('extract <moduleName>')
      .description('Extract a module from workspace components (workspace mode). Run from workspace root.')
      .requiredOption('--to <path>', 'Module repo path (must be clean git working tree)')
      .option(
        '--ai-provider <provider>',
        'AI provider for wiring removal (e.g. ollama, mock, inline). Use inline to emit .thonnas/tmp/module-extract-inline/TASKS.md + prompts without calling an LLM.',
      )
      .option('-y, --yes', 'Skip confirmation prompts')
      .option('--json', 'Output in JSON format')
      .option('-q, --quiet', 'Suppress non-error output')
      .action(async (moduleName: string, extractOptions: any) => {
        try {
          const opts = typeof extractOptions?.opts === 'function' ? extractOptions.opts() : extractOptions;
          const globalOpts = program.opts<GlobalOptions>();
          const { ModuleExtractCommand } = await import('../commands/module/extract');
          const cmd = new ModuleExtractCommand(globalOpts, moduleName, {
            to: opts.to,
            aiProvider: opts.aiProvider ?? globalOpts.aiProvider,
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Module extract command failed');
        }
      });

    moduleCmd
      .command('install <package>')
      .alias('i')
      .description('Install a module into existing components')
      .option('--use-ai-merge [value]', 'Enable/disable AI-assisted patch merging (true|false|0|1, default: true)', 'true')
      .option('--skip-ai-validation', 'Skip Tier 4 AI validation (faster/cheaper, less reliable)')
      .action(async (packageName, options) => {
        try {
          const { ModuleInstallCommand } = await import('../commands/module/install');
          const globalOpts = getGlobalOpts();

          // Parse --use-ai-merge value (supports true/false/0/1, defaults to true)
          let useAiMerge = true; // Default
          if (options.useAiMerge !== undefined) {
            const value = String(options.useAiMerge).toLowerCase();
            useAiMerge = value !== 'false' && value !== '0';
          }

          const installCmd = new ModuleInstallCommand({
            ...globalOpts,
            useAiMerge,
            aiProvider: globalOpts.aiProvider || process.env.THONNAS_AI_PROVIDER || 'cursor',
            skipAiValidation: options.skipAiValidation || globalOpts.skipAiValidation || false,
          }, [packageName]);
          await installCmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Module install command failed');
        }
      })
      .addHelpText('after', `
Global Options (available for this command):
  -y, --yes                       Skip confirmation prompts (auto-select first option for one-of dependencies)
  --use-local-packages [path]     Use local packages instead of registry (default: .thonnas/packages/mocks/@thonnas)
  -v, --verbose                   Enable verbose logging
  --debug                         Enable debug logging
  --quiet                         Suppress non-essential output
  --json                          Output in JSON format
  --dry-run                       Simulate actions without making changes
  --force                         Force operation, skip safety checks

AI-Assisted Merge Options (4-Tier System):
  --use-ai-merge [value]          Enable/disable AI-assisted merging (default: true)
                                  Values: true, false, 0, 1
                                  Tier 1: git apply
                                  Tier 2: git apply --3way
                                  Tier 3: AI Smart Patch (merge)
                                  Tier 4: AI Smart Patch Reviewer (validation)
  
  --ai-provider <provider>        AI provider to use (cursor, claude, deepseek, gpt-4, ollama, mock)
  
  --skip-ai-validation            Skip Tier 4 validation (faster/cheaper, less reliable)

Examples:
  # Install module (AI merge enabled by default)
  $ thonnas module install @thonnas/tm-health

  # Install specific version (AI merge enabled by default)
  $ thonnas module install @thonnas/tm-health@1.0.0

  # Explicitly enable AI-assisted merge
  $ thonnas module install @thonnas/tm-health --use-ai-merge
  $ thonnas module install @thonnas/tm-health --use-ai-merge=true

  # Disable AI merge (use only git apply/3-way, no AI)
  $ thonnas module install @thonnas/tm-health --use-ai-merge=false
  $ thonnas module install @thonnas/tm-health --use-ai-merge=0

  # Use specific AI provider (CodeLlama via Ollama)
  $ thonnas module install @thonnas/tm-health --ai-provider ollama-codellama:7b

  # Skip Tier 4 validation (faster, but less reliable)
  $ thonnas module install @thonnas/tm-health --skip-ai-validation

  # Auto-select first option for one-of dependencies (non-interactive)
  $ thonnas module install @thonnas/tm-health --yes

  # Use local packages for testing
  $ thonnas module install @thonnas/tm-health --use-local-packages

  # Use local packages from custom path
  $ thonnas module install @thonnas/tm-health --use-local-packages=/path/to/packages

Configuration:
  AI Provider can be set via:
  1. --ai-provider flag (highest priority)
  2. THONNAS_AI_PROVIDER environment variable
  3. Default: 'cursor'

  Supported AI providers: cursor, claude, deepseek, gpt-4, ollama, mock
`);

    moduleCmd
      .command('build <moduleNameOrPath>')
      .description('Build module dist artifacts (run from module repo root)')
      .option('-y, --yes', 'Skip confirmation prompts')
      .option('--json', 'Output in JSON format')
      .option('-q, --quiet', 'Suppress non-error output')
      .option('--version <version>', 'Module version for generated metadata')
      .option('--prev-version <path>', 'Path to previous module repo; emit patches/update/ diffs without dropping the create-all set')
      .option('--output-dir <dir>', 'Output directory for dist (default: dist)')
      .option(
        '--ai-provider <provider>',
        'AI provider for wiring extraction (use "inline" to defer patches to prompts under .thonnas/tmp/module-build-inline/)',
      )
      .option('--use-ai-extractor', 'Enable AI-assisted wiring patch extraction')
      .action(async (moduleNameOrPath: string, buildOptions: any) => {
        try {
          const { ModuleBuildCommand } = await import('../commands/module/build');
          const globalOpts = program.opts<GlobalOptions>();
          const cmd = new ModuleBuildCommand(globalOpts, moduleNameOrPath, {
            useAiExtractor: buildOptions.useAiExtractor,
            aiProvider: buildOptions.aiProvider,
            version: buildOptions.version,
            prevVersion: buildOptions.prevVersion,
            outputDir: buildOptions.outputDir,
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Module build command failed');
        }
      });

    moduleCmd
      .command('validate <moduleNameOrPath>')
      .description('Validate module README and .rulesync/rules (run from module repo root)')
      .option('--json', 'Output in JSON format')
      .option('-q, --quiet', 'Suppress non-error output')
      .action(async (moduleNameOrPath: string, validateOptions: any) => {
        try {
          const { ModuleValidateCommand } = await import('../commands/module/validate');
          const globalOpts = program.opts<GlobalOptions>();
          const cmd = new ModuleValidateCommand(globalOpts, moduleNameOrPath, {
            yes: validateOptions.yes,
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Module validate command failed');
        }
      });

    moduleCmd
      .command('pack <moduleNameOrPath>')
      .description('Pack module dist artifacts into .tgz tarball (run from module repo after build)')
      .option('-y, --yes', 'Skip confirmation prompts')
      .option('--json', 'Output in JSON format')
      .option('-q, --quiet', 'Suppress non-error output')
      .option('--dist-dir <path>', 'Explicit path to dist package directory')
      .action(async (moduleNameOrPath: string, packOptions: any) => {
        try {
          const { ModulePackCommand } = await import('../commands/module/pack');
          const globalOpts = program.opts<GlobalOptions>();
          const cmd = new ModulePackCommand(globalOpts, moduleNameOrPath, {
            yes: packOptions.yes,
            distDir: packOptions.distDir,
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Module pack command failed');
        }
      });

    moduleCmd
      .command('dev-link <moduleNameOrPath>')
      .description('Link module repo into workspace for development (workspace mode). Creates worktree + symlinks.')
      .requiredOption('--source <path>', 'Path to module repo (git repo with components/ layout)')
      .option('-y, --yes', 'Skip confirmation prompts')
      .option('--json', 'Output in JSON format')
      .option('-q, --quiet', 'Suppress non-error output')
      .action(async (moduleNameOrPath: string, devLinkOptions: any) => {
        try {
          const { ModuleDevLinkCommand } = await import('../commands/module/dev-link');
          const globalOpts = program.opts<GlobalOptions>();
          const cmd = new ModuleDevLinkCommand(globalOpts, moduleNameOrPath, {
            source: devLinkOptions.source,
            yes: devLinkOptions.yes,
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Module dev-link command failed');
        }
      });

    moduleCmd
      .command('dev-unlink <moduleNameOrPath>')
      .description('Remove module dev-link and restore module paths from git (workspace mode)')
      .option('-y, --yes', 'Unlink even if worktree has uncommitted changes (no data loss; worktree unchanged)')
      .option('--json', 'Output in JSON format')
      .option('-q, --quiet', 'Suppress non-error output')
      .action(async (moduleNameOrPath: string, devUnlinkOptions: any) => {
        try {
          const { ModuleDevUnlinkCommand } = await import('../commands/module/dev-unlink');
          const globalOpts = program.opts<GlobalOptions>();
          const cmd = new ModuleDevUnlinkCommand(globalOpts, moduleNameOrPath, {
            yes: devUnlinkOptions.yes,
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Module dev-unlink command failed');
        }
      });

    moduleCmd
      .command('list')
      .alias('ls')
      .description('List installed modules')
      .action(async () => {
        try {
          const { ModuleListCommand } = await import('../commands/module/list');
          const globalOpts = program.opts<GlobalOptions>();
          const listCmd = new ModuleListCommand(globalOpts);
          await listCmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Module list command failed');
        }
      });

    const libCmd = program
      .command('lib')
      .alias('l')
      .description(
        'Manage libs under .thonnas/libs. Deploy with `lib ci`; author graphs with `lib install`; live-edit with dest-link.',
      );

    libCmd
      .command('build <libPath>')
      .description('Build lib dist artifacts by copying package-ready content')
      .option('--output-dir <dir>', 'Output directory for dist artifacts (default: <libPath>/dist)')
      .option('--prev-version <path>', 'Path to previous lib checkout; emit thonnas-update.json increment without dropping the full copy')
      .option('--json', 'Output in JSON format')
      .option('-q, --quiet', 'Suppress non-error output')
      .action(async (libPath: string, buildOptions: any) => {
        try {
          const { LibBuildCommand } = await import('../commands/lib/build');
          const globalOpts = {
            ...getGlobalOpts(),
            json: buildOptions.json,
            quiet: buildOptions.quiet,
          };
          const cmd = new LibBuildCommand(globalOpts, libPath, {
            outputDir: buildOptions.outputDir,
            prevVersion: buildOptions.prevVersion,
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Lib build command failed');
        }
      });

    libCmd
      .command('pack [libPath]')
      .description('Pack lib dist artifacts into .tgz tarball')
      .option('--dist-dir <path>', 'Explicit path to dist package directory')
      .option('--json', 'Output in JSON format')
      .option('-q, --quiet', 'Suppress non-error output')
      .action(async (libPath: string | undefined, packOptions: any) => {
        try {
          const { LibPackCommand } = await import('../commands/lib/pack');
          const globalOpts = {
            ...getGlobalOpts(),
            json: packOptions.json,
            quiet: packOptions.quiet,
          };
          const cmd = new LibPackCommand(globalOpts, libPath, {
            distDir: packOptions.distDir,
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Lib pack command failed');
        }
      });

    libCmd
      .command('ci [packages...]')
      .alias('clean-install')
      .description(
        'Deploy: recopy exact locked lib versions from thonnas-package-lock.json. Never writes the lock or thonnas-package.json. Does not patch components/.',
      )
      .option('--replace-dev-link', 'Replace a recorded lib dest-link with a published copy')
      .action(async (packages: string[] = [], ciOptions: { replaceDevLink?: boolean }) => {
        try {
          const { LibCiCommand } = await import('../commands/lib/ci');
          const globalOpts = {
            ...getGlobalOpts(),
            replaceDevLink: Boolean(ciOptions.replaceDevLink),
          };
          const cmd = new LibCiCommand(globalOpts, packages);
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Lib ci command failed');
        }
      });

    libCmd
      .command('install [package]')
      .alias('i')
      .description(
        'Author: install declared libs and their full graphs (libs, components, modules). Not a deploy restore — use lib ci for that.',
      )
      .option('--replace-dev-link', 'Replace a recorded lib dest-link with a published copy')
      .action(async (packageName: string | undefined, installOptions: { replaceDevLink?: boolean }) => {
        try {
          const { LibInstallCommand } = await import('../commands/lib/install');
          const globalOpts = {
            ...getGlobalOpts(),
            replaceDevLink: Boolean(installOptions.replaceDevLink),
          };
          const installCmd = new LibInstallCommand(globalOpts, packageName ? [packageName] : []);
          await installCmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Lib install command failed');
        }
      });

    libCmd
      .command('list')
      .alias('ls')
      .description('List installed libs')
      .action(async () => {
        try {
          const { LibListCommand } = await import('../commands/lib/list');
          const globalOpts = getGlobalOpts();
          const listCmd = new LibListCommand(globalOpts);
          await listCmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Lib list command failed');
        }
      });

    libCmd
      .command('dest-link')
      .description('Link a local lib repo into .thonnas/libs/{key} via git worktree (project or workspace)')
      .option('--lib <key>', 'Lib install key')
      .option('--name <key>', 'Alias of --lib')
      .option('--source <path>', 'Path to the lib git repo')
      .option('--list', 'List recorded lib dest-links')
      .option('--apply', 'Recreate dest-links from .thonnas/lib-dev-links.json')
      .action(async (destLinkOptions: any) => {
        try {
          const { LibDevLinkCommand } = await import('../commands/lib/dev-link');
          const cmd = new LibDevLinkCommand(getGlobalOpts(), {
            lib: destLinkOptions.lib,
            name: destLinkOptions.name,
            source: destLinkOptions.source,
            list: destLinkOptions.list,
            apply: destLinkOptions.apply,
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Lib dest-link command failed');
        }
      });

    libCmd
      .command('dest-unlink')
      .description('Remove a lib dest-link (keeps the worktree unless --delete-worktree)')
      .option('--lib <key>', 'Lib install key')
      .option('--name <key>', 'Alias of --lib')
      .option('--delete-worktree', 'Also remove the git worktree when it is clean')
      .option('-y, --yes', 'Confirm --delete-worktree without a prompt')
      .action(async (destUnlinkOptions: any) => {
        try {
          const { LibDevUnlinkCommand } = await import('../commands/lib/dev-unlink');
          const cmd = new LibDevUnlinkCommand(getGlobalOpts(), {
            lib: destUnlinkOptions.lib,
            name: destUnlinkOptions.name,
            deleteWorktree: destUnlinkOptions.deleteWorktree,
            yes: destUnlinkOptions.yes,
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Lib dest-unlink command failed');
        }
      });

    const infraCmd = program
      .command('infra')
      .description('Plan and manage infrastructure deployments');

    infraCmd
      .command('plan')
      .requiredOption('--env <env>', 'Target environment (development, beta, staging, production)')
      .option('--image-tag <tag>', 'ECR image tag to deploy', 'latest')
      .option('--git-tag <tag>', 'Git tag to check out for compose-host deployments')
      .option(
        '--deploy-slug <slug>',
        'URL-safe deploy namespace for templates (hosts, buckets); overrides THONNAS_DEPLOY_SLUG for providers',
      )
      .option('--component <component>', 'Run infra planning only for the specified provider component key')
      .option('--strategies <keys>', 'Comma-separated strategy keys to plan')
      .option('--target-component <keys>', 'Comma-separated app component keys to include (aggregator filter)')
      .addHelpText(
        'after',
        '\nProvider-specific flags: --<provider-key>:<name>=<value> or --<provider-key>:<name> <value> (see thonnas.infra_provider.key). Example: --infra-cdk:region=us-east-2 or --infra-cdk:region us-east-2\n',
      )
      .action(async (infraOptions) => {
        try {
          const { InfraPlanCommand } = await import('../commands/infra/plan');
          const globalOpts = getGlobalOpts();
          const cmd = new InfraPlanCommand({
            ...globalOpts,
            env: infraOptions.env,
            imageTag: infraOptions.imageTag,
            gitTag: infraOptions.gitTag,
            deploySlug: infraOptions.deploySlug,
            component: infraOptions.component,
            strategies: parseStrategyFilter(infraOptions.strategies),
            targetComponents: parseStrategyFilter(infraOptions.targetComponent),
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Infra plan command failed');
        }
      });

    infraCmd
      .command('graph')
      .description(
        'Build the project-wide strategy-dependency graph (FEAT-011) so any infra provider can read one generated file instead of re-implementing discovery',
      )
      .option('--env <env>', 'Environment whose thonnas-infra.json blocks to read', 'development')
      .option('--output <path>', 'Write the graph to this path instead of project/generated/infra-graph.{env}.json')
      .option('--stdout', 'Print the graph as JSON to stdout')
      .action(async (graphOptions) => {
        try {
          const { InfraGraphCommand } = await import('../commands/infra/graph');
          const globalOpts = getGlobalOpts();
          const cmd = new InfraGraphCommand({
            ...globalOpts,
            env: graphOptions.env,
            output: graphOptions.output,
            stdout: Boolean(graphOptions.stdout),
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Infra graph command failed');
        }
      });

    infraCmd
      .command('apply')
      .requiredOption('--env <env>', 'Target environment (development, beta, staging, production)')
      .option('--image-tag <tag>', 'ECR image tag to deploy', 'latest')
      .option('--git-tag <tag>', 'Git tag to check out for compose-host deployments')
      .option(
        '--deploy-slug <slug>',
        'URL-safe deploy namespace for templates (hosts, buckets); overrides THONNAS_DEPLOY_SLUG for providers',
      )
      .option('--component <component>', 'Run infra apply only for the specified provider component key')
      .option('--strategies <keys>', 'Comma-separated strategy keys to apply')
      .option('--target-component <keys>', 'Comma-separated app component keys to include (aggregator filter)')
      .addHelpText(
        'after',
        '\nProvider-specific flags: --<provider-key>:<name>=<value> (see thonnas infra plan --help).\n',
      )
      .action(async (infraOptions) => {
        try {
          const { InfraApplyCommand } = await import('../commands/infra/apply');
          const globalOpts = getGlobalOpts();
          const cmd = new InfraApplyCommand({
            ...globalOpts,
            env: infraOptions.env,
            imageTag: infraOptions.imageTag,
            gitTag: infraOptions.gitTag,
            deploySlug: infraOptions.deploySlug,
            component: infraOptions.component,
            strategies: parseStrategyFilter(infraOptions.strategies),
            targetComponents: parseStrategyFilter(infraOptions.targetComponent),
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Infra apply command failed');
        }
      });

    infraCmd
      .command('destroy')
      .requiredOption('--env <env>', 'Target environment (development, beta, staging, production)')
      .option('--image-tag <tag>', 'ECR image tag to deploy', 'latest')
      .option('--git-tag <tag>', 'Git tag to check out for compose-host deployments')
      .option(
        '--deploy-slug <slug>',
        'URL-safe deploy namespace for templates (hosts, buckets); overrides THONNAS_DEPLOY_SLUG for providers',
      )
      .option('--component <component>', 'Run infra destroy only for the specified provider component key')
      .option(
        '--strategies <keys>',
        'Comma-separated strategy keys to destroy (omit to destroy all planned stacks)',
      )
      .option('--target-component <keys>', 'Comma-separated app component keys to include (aggregator filter)')
      .option('-y, --yes', 'Skip the destroy confirmation prompt after printing the stack list')
      .addHelpText(
        'after',
        '\nProvider-specific flags: --<provider-key>:<name>=<value> (see thonnas infra plan --help).\n',
      )
      .action(async (infraOptions) => {
        try {
          const { InfraDestroyCommand } = await import('../commands/infra/destroy');
          const globalOpts = getGlobalOpts();
          const cmd = new InfraDestroyCommand({
            ...globalOpts,
            env: infraOptions.env,
            imageTag: infraOptions.imageTag,
            gitTag: infraOptions.gitTag,
            deploySlug: infraOptions.deploySlug,
            component: infraOptions.component,
            strategies: parseStrategyFilter(infraOptions.strategies),
            targetComponents: parseStrategyFilter(infraOptions.targetComponent),
            yes: Boolean(infraOptions.yes || globalOpts.yes),
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Infra destroy command failed');
        }
      });

    infraCmd
      .command('bootstrap')
      .description('Run package infra.bootstrap commands then optional filtered apply')
      .requiredOption('--env <env>', 'Target environment (development, beta, staging, production)')
      .option('--image-tag <tag>', 'ECR image tag to deploy', 'latest')
      .option('--git-tag <tag>', 'Git tag to check out for compose-host deployments')
      .option(
        '--deploy-slug <slug>',
        'URL-safe deploy namespace for templates (hosts, buckets); overrides THONNAS_DEPLOY_SLUG for providers',
      )
      .option('--component <component>', 'Run filtered apply only for the specified provider component key')
      .option('--target-component <keys>', 'Comma-separated app component keys to include (aggregator filter)')
      .action(async (bootstrapOptions) => {
        try {
          const { InfraBootstrapCommand } = await import('../commands/infra/bootstrap');
          const globalOpts = getGlobalOpts();
          const cmd = new InfraBootstrapCommand({
            ...globalOpts,
            env: bootstrapOptions.env,
            imageTag: bootstrapOptions.imageTag,
            gitTag: bootstrapOptions.gitTag,
            deploySlug: bootstrapOptions.deploySlug,
            component: bootstrapOptions.component,
            targetComponents: parseStrategyFilter(bootstrapOptions.targetComponent),
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Infra bootstrap command failed');
        }
      });

    const identityCmd = infraCmd
      .command('identity')
      .description('Federated cloud identity for infra providers');

    identityCmd
      .command('assume')
      .requiredOption('--env <env>', 'Target environment (development, beta, staging, production)')
      .option('--component <component>', 'Run identity assume only for the specified provider component key')
      .action(async (identityOptions) => {
        try {
          const { InfraIdentityAssumeCommand } = await import('../commands/infra/identity-assume');
          const globalOpts = getGlobalOpts();
          const cmd = new InfraIdentityAssumeCommand({
            ...globalOpts,
            env: identityOptions.env,
            component: identityOptions.component,
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Infra identity assume command failed');
        }
      });

    const { registerReleaseCommands } = await import('../commands/release/register');
    registerReleaseCommands(program, { getGlobalOpts, handleCommandError });

    program
      .command('rollback')
      .description(
        'Undo a persisted release run. --release-id is required. --component and --target-component are optional filters (same as thonnas release).',
      )
      .requiredOption('--env <env>', 'Target environment (development, beta, staging, production)')
      .option('--release-id <id>', 'Persisted run receipt to undo (from thonnas release history)')
      .option('--component <key>', 'Run rollback only for the specified provider component key')
      .option('--target-component <keys>', 'Comma-separated app component keys to roll back')
      .option('--lib <key>', 'Target lib key')
      .option('--module <key>', 'Target module key')
      .option('--image-tag <tag>', 'Unused for static rollback; kept for flag parity with release')
      .addHelpText(
        'after',
        '\n--release-id is required. List ids with `thonnas release history --env`. Rollback writes a new receipt; it does not rewind history.\nSame filters as thonnas release. There is no environment named "release".\n',
      )
      .action(async (rollbackOptions) => {
        try {
          const { ReleaseCommand } = await import('../commands/release/release');
          const globalOpts = getGlobalOpts();
          const cmd = new ReleaseCommand({
            ...globalOpts,
            env: rollbackOptions.env,
            component: rollbackOptions.component,
            targetComponent: rollbackOptions.targetComponent,
            lib: rollbackOptions.lib,
            module: rollbackOptions.module,
            imageTag: rollbackOptions.imageTag,
            releaseId: rollbackOptions.releaseId,
            hook: 'rollback',
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Rollback command failed');
        }
      });

    // Transaction utilities
    const transactionCmd = program
      .command('transaction')
      .alias('txn')
      .description('Inspect and recover CLI transactions');

    transactionCmd
      .command('list')
      .description('List failed transactions')
      .action(async () => {
        try {
          const { TransactionRecoverCommand } = await import('../commands/transaction/recover');
          const globalOpts = program.opts<GlobalOptions>();
          const cmd = new TransactionRecoverCommand(globalOpts);
          await cmd.execute('list');
        } catch (error: any) {
          handleCommandError(error, 'Transaction list command failed');
        }
      });

    transactionCmd
      .command('inspect <transactionId>')
      .description('Inspect a specific transaction log')
      .action(async (transactionId) => {
        try {
          const { TransactionRecoverCommand } = await import('../commands/transaction/recover');
          const globalOpts = program.opts<GlobalOptions>();
          const cmd = new TransactionRecoverCommand(globalOpts);
          await cmd.execute('inspect', transactionId);
        } catch (error: any) {
          handleCommandError(error, 'Transaction inspect command failed');
        }
      });

    transactionCmd
      .command('recover [transactionId]')
      .description('Recover or clean up a failed transaction')
      .action(async (transactionId) => {
        try {
          const { TransactionRecoverCommand } = await import('../commands/transaction/recover');
          const globalOpts = program.opts<GlobalOptions>();
          const cmd = new TransactionRecoverCommand(globalOpts);
          await cmd.execute('recover', transactionId);
        } catch (error: any) {
          handleCommandError(error, 'Transaction recover command failed');
        }
      });

    // Run command
    program
      .command('run')
      .description('Run a script defined in thonnas-package.json')
      .argument('[script]', 'Name of the script to run')
      .argument('[scriptArgs...]', 'Arguments to pass to the script')
      .option('--list', 'List all available scripts')
      .option('--component <name>', 'Run script from this component\'s thonnas-package.json (components/<name>)')
      .option('--module <name>', 'Run script from this module\'s thonnas-package.json (requires --component)')
      .option('--lib <key>', 'Run script from this installed lib\'s thonnas-package.json (.thonnas/libs/<key>)')
      .allowExcessArguments(true)
      .action(async (scriptName: string | undefined, scriptArgs: string[] = [], actionArg: unknown) => {
        try {
          const globalOpts = program.opts<GlobalOptions>();
          const runOpts = (typeof (actionArg as Command)?.opts === 'function'
            ? (actionArg as Command).opts<RunCommandOptions>()
            : (actionArg as RunCommandOptions) ?? {}) as RunCommandOptions;
          const cmd = new RunCommand(globalOpts);
          const combinedArgs = gatherScriptArgs(scriptArgs);
          await cmd.execute(scriptName, combinedArgs, { ...globalOpts, ...runOpts });
        } catch (error: any) {
          handleCommandError(error, 'Run command failed');
        }
      })
      .addHelpText('after', `
Aliases:
  thonnas start [...args]   Run the "start" script
  thonnas stop [--reset]    Run the "stop" script
  thonnas test [...args]    Run the "test" script
  thonnas build [...args]   Run the "build" script

Scope (default: all discovered thonnas-package.json files — root, libs, components, modules):
  --component <name>   Use only components/<name>/thonnas-package.json
  --module <name>      Use only that module's thonnas-package.json (requires --component)
  --lib <key>          Use only .thonnas/libs/<key>/thonnas-package.json (not with --component/--module)
`);

    // @intent Provide ergonomic aliases for common scripts (support --component, --module)
    const registerScriptAlias = (alias: string, targetScript: string) => {
      program
        .command(`${alias} [scriptArgs...]`)
        .description(`Run the "${targetScript}" script (alias for "run ${targetScript}")`)
        .option('--component <name>', 'Run from this component\'s thonnas-package.json')
        .option('--module <name>', 'Run from this module\'s thonnas-package.json (requires --component)')
        .option('--lib <key>', 'Run from this installed lib\'s thonnas-package.json')
        .allowExcessArguments(true)
        .action(async (scriptArgs: string[] = [], actionArg: unknown) => {
          try {
            const globalOpts = program.opts<GlobalOptions>();
            const runOpts = (typeof (actionArg as Command)?.opts === 'function'
              ? (actionArg as Command).opts<RunCommandOptions>()
              : (actionArg as RunCommandOptions) ?? {}) as RunCommandOptions;
            const cmd = new RunCommand(globalOpts);
            const combinedArgs = gatherScriptArgs(scriptArgs);
            await cmd.execute(targetScript, combinedArgs, { ...globalOpts, ...runOpts });
          } catch (error: any) {
            handleCommandError(error, `${alias} command failed`);
          }
        });
    };

    // @intent thonnas start --env <env>: run scripts/start.{env}.sh for each component (default env: development)
    program
      .command('start')
      .description('Run scripts/start.{env}.sh for each component that has one')
      .option('--env <name>', 'Environment name (default: development)', 'development')
      .option('--skip <pattern>', 'Skip components matching glob pattern (repeatable, e.g. --skip mobile*)', collect, [])
      .option('-v, --verbose', 'Stream output from each component start script to the terminal')
      .action(async (startOptions: { env: string; skip?: string[]; verbose?: boolean }) => {
        try {
          const { StartCommand } = await import('../commands/start');
          const globalOpts = program.opts<GlobalOptions>();
          const cmd = new StartCommand({
            ...globalOpts,
            env: startOptions.env,
            skip: startOptions.skip,
            verbose: startOptions.verbose ?? globalOpts.verbose,
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Start command failed');
        }
      });

    // @intent thonnas stop --env <env> [--reset]: run scripts/stop.{env}.sh for each component (--reset removes volumes and images)
    program
      .command('stop')
      .description('Run scripts/stop.{env}.sh for each component that has one')
      .option('--env <name>', 'Environment name (default: development)', 'development')
      .option('--skip <pattern>', 'Skip components matching glob pattern (repeatable, e.g. --skip mobile*)', collect, [])
      .option('-v, --verbose', 'Stream output from each component stop script to the terminal')
      .option('--reset', 'Remove volumes and images (docker compose down -v --rmi local)', false)
      .action(async (stopOptions: { env: string; skip?: string[]; reset?: boolean; verbose?: boolean }) => {
        try {
          const { StopCommand } = await import('../commands/stop');
          const globalOpts = program.opts<GlobalOptions>();
          const cmd = new StopCommand({
            ...globalOpts,
            env: stopOptions.env,
            skip: stopOptions.skip,
            reset: stopOptions.reset,
            verbose: stopOptions.verbose ?? globalOpts.verbose,
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Stop command failed');
        }
      });

    registerScriptAlias('test', 'test');
    // @intent thonnas setup — run scripts/setup.sh or scripts/setup.<env>.sh per lib/component/module
    program
      .command('setup')
      .description('Run scripts/setup.sh or scripts/setup.<env>.sh for each lib, component, and module (libs first)')
      .option('--env <name>', 'Environment name (use scripts/setup.<name>.sh when present, else scripts/setup.sh)')
      .option('--continue-on-error', 'Continue after failures; collect all results')
      .option('--component <key>', 'Run setup only for the specified component')
      .option('--module <key|*>', 'Run setup for module(s): * = all in component, or module key')
      .option('--lib <key>', 'Run setup only for the specified installed lib')
      .option('--skip <pattern>', 'Skip components, modules, or libs matching glob pattern (repeatable, e.g. --skip mobile* --skip tm-health-check)', collect, [])
      .option('--skip-if-missing', 'Skip when --component or --lib has no setup script', true)
      .option('-v, --verbose', 'Stream output from each setup script to the terminal')
      .option('--ni', 'Non-interactive: pass --ni to setup scripts')
      .action(async (setupOpts: { env?: string; continueOnError?: boolean; component?: string; module?: string; lib?: string; skip?: string[]; skipIfMissing?: boolean; ni?: boolean; verbose?: boolean }) => {
        try {
          const { SetupCommand } = await import('../commands/setup');
          const globalOpts = getGlobalOpts();
          const cmd = new SetupCommand({
            ...globalOpts,
            env: setupOpts.env,
            continueOnError: setupOpts.continueOnError,
            component: setupOpts.component,
            module: setupOpts.module,
            lib: setupOpts.lib,
            skip: setupOpts.skip,
            skipIfMissing: setupOpts.skipIfMissing,
            ni: setupOpts.ni,
            verbose: setupOpts.verbose ?? globalOpts.verbose,
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Setup command failed');
        }
      })
      .addHelpText('after', `
Used to prepare the repo before thonnas config setup and thonnas build.
With --env <name>: runs scripts/setup.<name>.sh if it exists, otherwise scripts/setup.sh. Without --env: runs scripts/setup.sh only. Skips units with no setup script.
`);

    // @intent thonnas build = metadata-driven orchestration (not run build script); --env aligned with config/start
    program
      .command('build')
      .description('Run scripts/build.sh for each lib, component, and module that has one (libs first)')
      .option('--env <name>', 'Environment name (default: development)', 'development')
      .option('--continue-on-error', 'Continue building after failures; collect all results')
      .option('--component <key>', 'Build only the specified component')
      .option('--module <key|*>', 'Build module(s): * = all in component, or module key')
      .option('--lib <key>', 'Build only the specified installed lib')
      .option('--skip <pattern>', 'Skip components, modules, or libs matching glob pattern (repeatable, e.g. --skip mobile* --skip tm-health-check)', collect, [])
      .option('--skip-if-missing', 'Skip when --component or --lib has no scripts/build.sh', true)
      .option('-v, --verbose', 'Stream output from each build script to the terminal')
      .action(async (buildOpts: { env?: string; continueOnError?: boolean; component?: string; module?: string; lib?: string; skip?: string[]; skipIfMissing?: boolean; verbose?: boolean }) => {
        try {
          const { BuildCommand } = await import('../commands/build');
          const globalOpts = getGlobalOpts();
          const cmd = new BuildCommand({
            ...globalOpts,
            env: buildOpts.env,
            continueOnError: buildOpts.continueOnError,
            component: buildOpts.component,
            module: buildOpts.module,
            lib: buildOpts.lib,
            skip: buildOpts.skip,
            skipIfMissing: buildOpts.skipIfMissing,
            verbose: buildOpts.verbose ?? globalOpts.verbose,
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Build command failed');
        }
      });

    // @intent Register the pref command for managing CLI user preferences (mode, AI, etc.)
    const { registerPrefCommand } = await import('../commands/pref/pref-command');
    registerPrefCommand(program);

    // @intent Register login/logout commands for marketplace authentication
    const { registerLoginCommand } = await import('../commands/login/login-command');
    registerLoginCommand(program);
    const { registerLogoutCommand } = await import('../commands/logout/logout-command');
    registerLogoutCommand(program);

    const configCmd = program.command('config').description('Resolve, apply, and set up project configuration');

    configCmd
      .command('resolve')
      .description('Resolve config metadata and generate per-environment artifacts')
      .option('--env <name>', 'Environment to resolve (repeatable)', collect, [])
      .option('--output <dir>', 'Output directory for generated files')
      .option('--infra <key>', 'Infra component to use for derivations (e.g., infra-docker, infra-cdk)')
      .option('--skip-infra', 'Skip running infra derivations (use existing generated files)')
      .option('--regenerate [filters]', 'Regenerate generated config values. Use "help" to see filter options.', collect, [])
      .option('--strict [value]', 'Fail on unresolved providers (default: true). Use --strict=false to warn and skip.', (v: string | boolean | undefined) => v === false || String(v).toLowerCase() === 'false' ? false : true, true)
      .option(
        '--git-tag [tag]',
        'Git ref for deploy context (overrides THONNAS_GIT_TAG). Omit value to use env only.',
      )
      .option(
        '--deploy-slug [slug]',
        'URL-safe deploy namespace for templates (hosts, buckets, DBs). Overrides THONNAS_DEPLOY_SLUG; omit value to use env only.',
      )
      .action(async (options) => {
        try {
          const { ConfigCommandRunner } = await import('../commands/config/config-command');
          const globalOpts = getGlobalOpts();
          const runner = new ConfigCommandRunner(globalOpts);

          // @intent Parse regenerate option: can be empty array (no flag), array with values, or boolean
          let regenerate: string | string[] | boolean | undefined;
          if (options.regenerate && options.regenerate.length > 0) {
            // Has filter values (e.g., --regenerate type:script --regenerate all)
            regenerate = options.regenerate;
          } else if (options.regenerate !== undefined && options.regenerate.length === 0) {
            // Flag present but no values - could be --regenerate with no args
            // Check if it was actually passed by looking at process.argv
            const hasRegenerateFlag = process.argv.some(arg => arg === '--regenerate' || arg.startsWith('--regenerate='));
            if (hasRegenerateFlag) {
              regenerate = true; // Means "regenerate all"
            }
          }

          // @intent Use global --dry-run option (defined as a global flag, not subcommand-specific)
          const dryRun = globalOpts.dryRun === true;
          const strict = options.strict === false || options.strict === 'false' ? false : true;

          await runner.resolve({
            environments: options.env && options.env.length ? options.env : undefined,
            outputDir: options.output,
            infraKey: options.infra,
            skipInfraDerivations: options.skipInfra,
            regenerate,
            dryRun,
            strict,
            gitTag: optionalCliString(options.gitTag),
            deploySlug: optionalCliString(options.deploySlug),
            bypassGeneratedConfigCache:
              options.gitTag !== undefined || options.deploySlug !== undefined,
          });
        } catch (error: any) {
          handleCommandError(error, 'Config resolve command failed');
        }
      });

    configCmd
      .command('apply')
      .description('Apply resolved configuration to infrastructure providers')
      .option('--env <name>', 'Environment to apply (repeatable)', collect, [])
      .option('--dry-run', 'Simulate provider changes without writing updates')
      .action(async (options) => {
        try {
          const { ConfigCommandRunner } = await import('../commands/config/config-command');
          const globalOpts = getGlobalOpts();
          const runner = new ConfigCommandRunner(globalOpts);
          await runner.apply({
            environments: options.env && options.env.length ? options.env : undefined,
            dryRun: options.dryRun,
          });
        } catch (error: any) {
          handleCommandError(error, 'Config apply command failed');
        }
      });

    configCmd
      .command('setup')
      .description('Capture missing user-provided secrets/configs via the selected implementation')
      .option('--env <name>', 'Environment to set up (repeatable)', collect, [])
      .option('--non-interactive', 'Fail instead of prompting for input')
      .option('--ni', 'Alias for --non-interactive')
      .option('--input <file>', 'JSON file with pre-seeded secrets (env -> component -> secret)')
      .option('--component <key>', 'Limit setup prompts to one component (e.g. ai-llm-cursor-cli)')
      .option('--skip-resolve', 'Skip running config resolve after setup')
      .addHelpText(
        'after',
        `
After prompts and config resolve, runs scripts/config.setup.after.<env>.sh if present,
otherwise scripts/config.setup.after.sh, on components and modules (same discovery as
thonnas setup). Missing scripts are skipped; a failing script fails config setup.
`,
      )
      .action(async (options) => {
        try {
          const { ConfigCommandRunner } = await import('../commands/config/config-command');
          const globalOpts = getGlobalOpts();
          const runner = new ConfigCommandRunner(globalOpts);
          await runner.setup({
            environments: options.env && options.env.length ? options.env : undefined,
            nonInteractive: Boolean(options.nonInteractive || options.ni),
            inputFile: options.input,
            skipResolve: options.skipResolve,
            component: optionalCliString(options.component),
          });
        } catch (error: any) {
          handleCommandError(error, 'Config setup command failed');
        }
      });

    // @intent Lookup config/env vars at runtime for other tools (e.g., db-migrate). --var or --key+--component output raw value (pipeable); --vars output JSON.
    configCmd
      .command('get')
      .description('Get config or environment variables. Use --vars for JSON list; --var for single raw value; or --key with --component (and optional --module) for config section raw value.')
      .option('--env <name>', 'Environment name (default: development)')
      .option('--vars <list>', 'Comma-separated variable names; output JSON')
      .option('--var <name>', 'Single env var name; output raw value only (for piping)')
      .option('--key <name>', 'Config key (use with --component to read from thonnas-config.json)')
      .option('--component <key>', 'Component key (required if --module is set). With --key, reads from that component\'s or module\'s thonnas-config.json.')
      .option('--module <name>', 'Module name (e.g. tm-docs). Requires --component. With --key, reads from component/module_path/module/thonnas-config.json.')
      .action(async (options) => {
        try {
          const { ConfigCommandRunner } = await import('../commands/config/config-command');
          const globalOpts = getGlobalOpts();
          const runner = new ConfigCommandRunner(globalOpts);
          const hasVars = !!options.vars;
          const hasKeyComponent = !!(options.key && options.component);
          const hasVar = !!options.var;
          if (options.module && !options.component) {
            console.log(JSON.stringify({ success: false, error: '--module requires --component.', resolved: {}, missing: [], warnings: [] }));
            process.exit(1);
          }
          if (!hasVars && !hasKeyComponent && !hasVar) {
            console.log(JSON.stringify({ success: false, error: 'Use --vars <list>, --var <name>, or --key with --component.', resolved: {}, missing: [], warnings: [] }));
            process.exit(1);
          }
          await runner.get({
            env: options.env,
            vars: options.vars,
            var: options.var,
            key: options.key,
            component: options.component,
            module: options.module,
          });
        } catch (error: any) {
          console.log(JSON.stringify({ success: false, error: error.message, resolved: {}, missing: [], warnings: [] }));
          process.exit(error.exitCode || 1);
        }
      });

    configCmd
      .command('update')
      .description('Force-write a secret into the secrets provider (rotate key)')
      .requiredOption('--key <name>', 'Secret key name (e.g. DATABASE_PASSWORD)')
      .requiredOption('--value <value>', 'New value to write')
      .option('--env <name>', 'Environment to update (repeatable)', collect, [])
      .option('--component <key>', 'Only update for this component key')
      .action(async (options) => {
        try {
          const { ConfigCommandRunner } = await import('../commands/config/config-command');
          const globalOpts = getGlobalOpts();
          const runner = new ConfigCommandRunner(globalOpts);
          await runner.update({
            key: options.key,
            value: options.value,
            environments: options.env && options.env.length ? options.env : undefined,
            component: options.component,
          });
        } catch (error: any) {
          handleCommandError(error, 'Config update command failed');
        }
      });

    configCmd
      .command('reset')
      .description('Delete all config and secrets for environment(s): .env files, project config, secrets via providers, snapshot')
      .option('--env <name>', 'Environment to reset (repeatable)', collect, [])
      .action(async (options) => {
        try {
          const { ConfigCommandRunner } = await import('../commands/config/config-command');
          const globalOpts = getGlobalOpts();
          const runner = new ConfigCommandRunner(globalOpts);
          await runner.reset({
            environments: options.env && options.env.length ? options.env : ['development'],
          });
        } catch (error: any) {
          handleCommandError(error, 'Config reset command failed');
        }
      });

    configCmd
      .command('backup')
      .description('Backup config and secrets to .thonnas/config-backup.{env}.json (git-ignored)')
      .option('--env <name>', 'Environment to backup (repeatable)', collect, [])
      .action(async (options) => {
        try {
          const { ConfigCommandRunner } = await import('../commands/config/config-command');
          const globalOpts = getGlobalOpts();
          const runner = new ConfigCommandRunner(globalOpts);
          await runner.backup({
            environments: options.env && options.env.length ? options.env : ['development'],
          });
        } catch (error: any) {
          handleCommandError(error, 'Config backup command failed');
        }
      });

    configCmd
      .command('restore')
      .description('Restore config and secrets from .thonnas/config-backup.{env}.json')
      .option('--env <name>', 'Environment to restore (repeatable)', collect, [])
      .action(async (options) => {
        try {
          const { ConfigCommandRunner } = await import('../commands/config/config-command');
          const globalOpts = getGlobalOpts();
          const runner = new ConfigCommandRunner(globalOpts);
          await runner.restore({
            environments: options.env && options.env.length ? options.env : ['development'],
          });
        } catch (error: any) {
          handleCommandError(error, 'Config restore command failed');
        }
      });

    // Doctor command - Environment validation
    const { registerDoctorCommand } = await import('../commands/doctor');
    registerDoctorCommand(program);

    // @intent Register publish command — top-level, package-type agnostic (AC-WS-7.1)
    program
      .command('publish <tarball>')
      .description('Publish a packed tarball to the Thonnas marketplace registry (workspace mode only)')
      .option('-y, --yes', 'Skip confirmation prompts')
      .option(
        '--registry <url>',
        'Marketplace base URL (overrides env and project/preferences/thonnas-cli.json)',
      )
      .option('--json', 'Output in JSON format')
      .option('-q, --quiet', 'Suppress non-error output')
      .addHelpText(
        'after',
        '\nExamples:\n  thonnas publish dist/api-nest-1.0.0.tgz --yes\n  thonnas publish dist/@thonnas/tm-health-1.0.0.tgz --json\n  thonnas publish dist/pkg.tgz --registry http://127.0.0.1:3051 --yes',
      )
      .action(async (tarballPath: string, publishOptions: any) => {
        try {
          const { PublishCommand } = await import('../commands/publish');
          const globalOpts = program.opts<GlobalOptions>();
          const cmd = new PublishCommand(globalOpts, tarballPath, {
            yes: publishOptions.yes,
            registry: publishOptions.registry,
          });
          await cmd.execute();
        } catch (error: any) {
          handleCommandError(error, 'Publish command failed');
        }
      });

    const dbMigrateCmd = program.command('db-migrate').description('Run database migrations registered in thonnas-db.json');

    const addCommonOptions = (cmd: any) =>
      cmd
        .option('--env <name>', 'Environment to target (repeatable)', collect, [])
        .option('--component <key>', 'Filter by component key')
        .option('--module-path <path>', 'Filter by module path')
        .option('--db <db_component_key>', 'Filter by target DB component key (e.g., dbt-postgres)')
        .option('--lock', 'Enable advisory lock (if supported by runner)')
        .option('--no-lock', 'Disable advisory lock');

    addCommonOptions(
      dbMigrateCmd
        .command('plan')
        .description('Show planned migrations without executing')
        .option('--dry-run', 'Connect/validate without applying changes')
        .action(async (options: any) => {
          try {
            const { DbMigrateCommandRunner } = await import('../commands/db-migrate/db-migrate-command');
            const globalOpts = program.opts<GlobalOptions>();
            const runner = new DbMigrateCommandRunner(globalOpts);
            await runner.run({
              environments: options.env && options.env.length ? options.env : undefined,
              plan: true,
              dryRun: options.dryRun,
              component: options.component,
              modulePath: options.modulePath,
              db: options.db,
              lock: options.lock,
            });
          } catch (error: any) {
            handleCommandError(error, 'Db-migrate plan command failed');
          }
        }),
    );

    addCommonOptions(
      dbMigrateCmd
        .command('up')
        .description('Apply pending migrations')
        .option('--dry-run', 'Connect/validate without applying changes')
        .action(async (options: any) => {
          try {
            const { DbMigrateCommandRunner } = await import('../commands/db-migrate/db-migrate-command');
            const globalOpts = program.opts<GlobalOptions>();
            const runner = new DbMigrateCommandRunner(globalOpts);
            await runner.run({
              environments: options.env && options.env.length ? options.env : undefined,
              dryRun: options.dryRun,
              component: options.component,
              modulePath: options.modulePath,
              db: options.db,
              lock: options.lock,
            });
          } catch (error: any) {
            handleCommandError(error, 'Db-migrate up command failed');
          }
        }),
    );

    addCommonOptions(
      dbMigrateCmd
        .command('down')
        .description('Rollback the last N migrations (default 1)')
        .argument('[n]', 'Number of steps to rollback', parseInt, 1)
        .action(async (n: number, options: any) => {
          try {
            const { DbMigrateCommandRunner } = await import('../commands/db-migrate/db-migrate-command');
            const globalOpts = program.opts<GlobalOptions>();
            const runner = new DbMigrateCommandRunner(globalOpts);
            await runner.run({
              environments: options.env && options.env.length ? options.env : undefined,
              down: n,
              component: options.component,
              modulePath: options.modulePath,
              db: options.db,
              lock: options.lock,
            });
          } catch (error: any) {
            handleCommandError(error, 'Db-migrate down command failed');
          }
        }),
    );

    addCommonOptions(
      dbMigrateCmd
        .command('redo')
        .description('Re-run the last migration (down + up)')
        .action(async (options: any) => {
          try {
            const { DbMigrateCommandRunner } = await import('../commands/db-migrate/db-migrate-command');
            const globalOpts = program.opts<GlobalOptions>();
            const runner = new DbMigrateCommandRunner(globalOpts);
            await runner.run({
              environments: options.env && options.env.length ? options.env : undefined,
              redo: true,
              component: options.component,
              modulePath: options.modulePath,
              db: options.db,
              lock: options.lock,
            });
          } catch (error: any) {
            handleCommandError(error, 'Db-migrate redo command failed');
          }
        }),
    );

    addCommonOptions(
      dbMigrateCmd
        .command('seed')
        .description('Run seeding scripts under migration_root/seeding')
        .option('--dry-run', 'Connect/validate without applying changes')
        .action(async (options: any) => {
          try {
            const { DbMigrateCommandRunner } = await import('../commands/db-migrate/db-migrate-command');
            const globalOpts = program.opts<GlobalOptions>();
            const runner = new DbMigrateCommandRunner(globalOpts);
            await runner.run({
              environments: options.env && options.env.length ? options.env : undefined,
              seed: true,
              dryRun: options.dryRun,
              component: options.component,
              modulePath: options.modulePath,
              db: options.db,
              lock: options.lock,
            });
          } catch (error: any) {
            handleCommandError(error, 'Db-migrate seed command failed');
          }
        }),
    );

    addCommonOptions(
      dbMigrateCmd
        .command('status')
        .description('Show current migration status')
        .action(async (options: any) => {
          try {
            const { DbMigrateCommandRunner } = await import('../commands/db-migrate/db-migrate-command');
            const globalOpts = program.opts<GlobalOptions>();
            const runner = new DbMigrateCommandRunner(globalOpts);
            await runner.run({
              environments: options.env && options.env.length ? options.env : undefined,
              status: true,
              component: options.component,
              modulePath: options.modulePath,
              db: options.db,
              lock: options.lock,
            });
          } catch (error: any) {
            handleCommandError(error, 'Db-migrate status command failed');
          }
        }),
    );

    addCommonOptions(
      dbMigrateCmd
        .command('history')
        .description('Show migration history')
        .action(async (options: any) => {
          try {
            const { DbMigrateCommandRunner } = await import('../commands/db-migrate/db-migrate-command');
            const globalOpts = program.opts<GlobalOptions>();
            const runner = new DbMigrateCommandRunner(globalOpts);
            await runner.run({
              environments: options.env && options.env.length ? options.env : undefined,
              history: true,
              component: options.component,
              modulePath: options.modulePath,
              db: options.db,
              lock: options.lock,
            });
          } catch (error: any) {
            handleCommandError(error, 'Db-migrate history command failed');
          }
        }),
    );

    addCommonOptions(
      dbMigrateCmd
        .command('init')
        .description('Run init scripts only (no incremental migrations)')
        .option('--dry-run', 'Connect/validate without applying changes')
        .action(async (options: any) => {
          try {
            const { DbMigrateCommandRunner } = await import('../commands/db-migrate/db-migrate-command');
            const globalOpts = program.opts<GlobalOptions>();
            const runner = new DbMigrateCommandRunner(globalOpts);
            await runner.run({
              environments: options.env && options.env.length ? options.env : undefined,
              initOnly: true,
              dryRun: options.dryRun,
              component: options.component,
              modulePath: options.modulePath,
              db: options.db,
              lock: options.lock,
            });
          } catch (error: any) {
            handleCommandError(error, 'Db-migrate init command failed');
          }
        }),
    );

    dbMigrateCmd
      .command('generate')
      .description('Generate a timestamped migration folder with up/down scripts from templates')
      .requiredOption('--component <key>', 'Component key that owns the migrations')
      .option('--module-path <path>', 'Module path within the component')
      .requiredOption('--db <db_component_key>', 'Target DB component key (e.g., dbt-postgres, dbt-mongo)')
      .option('--name <slug>', 'Optional slug to append after timestamp')
      .action(async (options: any) => {
        try {
          const { DbMigrateCommandRunner } = await import('../commands/db-migrate/db-migrate-command');
          const globalOpts = program.opts<GlobalOptions>();
          const runner = new DbMigrateCommandRunner(globalOpts);
          await runner.run({
            generate: {
              component: options.component,
              modulePath: options.modulePath,
              db: options.db,
              name: options.name,
            },
          });
        } catch (error: any) {
          handleCommandError(error, 'Db-migrate generate command failed');
        }
      });

    // Parse command line arguments (strip npm-style infra provider flags before Commander sees them)
    program.parse(preprocessArgvForInfraProviderArgs(process.argv));

    // Get global options (log level already applied in preAction / CommandBase)
    const opts = program.opts() as GlobalOptions;
    applyGlobalLogLevel(opts);
    if (opts.debug) {
      Logger.debug('Debug mode enabled');
    } else if (opts.verbose) {
      Logger.verbose('Verbose mode enabled');
    }

    // Configure output formatter
    if (opts.json) {
      OutputFormatter.setFormat({ json: true });
    }

    // Disable colors if not supported
    if (!Environment.supportsColor()) {
      Logger.setColors(false);
    }

    // Check Node.js version
    if (!Environment.checkNodeVersion(MIN_NODE_VERSION)) {
      Logger.error(`Node.js version ${MIN_NODE_VERSION} or higher is required`);
      Logger.error(`Current version: ${Environment.getNodeVersion()}`);
      process.exit(1);
    }

    // Check for updates (non-blocking, only in interactive mode)
    if (Environment.isInteractive() && !opts.quiet && !opts.json) {
      // Don't await - let it run in background
      UpdateNotifier.checkForUpdates().catch(() => {
        // Silently ignore update check failures
      });
    }

    // @intent Show help when no subcommand was requested (e.g. bare `thonnas` or `thonnas -v`)
    const argvSlice = preprocessArgvForInfraProviderArgs(process.argv).slice(2);
    const hasSubcommand = argvSlice.some((arg) => !arg.startsWith('-'));
    if (!hasSubcommand) {
      program.outputHelp();
    }

  } catch (error) {
    Logger.error(`Fatal error: ${(error as Error).message}`);
    if (process.env.DEBUG) {
      console.error((error as Error).stack);
    }
    process.exit(1);
  }
}

export { main };

// @intent Run when executed directly or via bin/thonnas wrapper (not when imported by Jest)
function isCliEntrypoint(): boolean {
  if (require.main === module) return true;
  const entry = require.main?.filename ?? '';
  return /(?:^|[/\\])bin[/\\]thonnas$/.test(entry);
}

if (isCliEntrypoint()) {
  main().catch((error) => {
    console.error('Unhandled error:', error);
    process.exit(1);
  });
}


