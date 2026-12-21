/**
 * Component Extract Command — copy a component to a standalone directory in workspace mode.
 * Per spec: discover modules, AI-remove wiring from wiring files, exclude module dirs, copy to target.
 * Uses temp workspace first; on error, cleans up temp so target is never partially updated.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import { CommandBase } from '../../lib/command-base';
import { ModeGuard } from '../../lib/mode-guard';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { GlobalOptions } from '../../lib/types';
import { copyWithGitignore } from '../../lib/copy-with-gitignore';
import { GitValidator } from '../../lib/git-validator';
import { PackageParser } from '../../lib/package-parser';
import {
  discoverComponents,
  discoverModules,
  discoverModuleRelevantFiles,
  DiscoveredComponent,
  DiscoveredModule,
  ModuleReferencingFileEntry,
} from '../../lib/discovery';
import { AIModuleWiringExtractor } from '../../lib/ai-module-wiring-extractor';
import { HostAiProvider } from '../../lib/ai-provider-host/host-ai-provider';
import {
  INLINE_COMPONENT_EXTRACT_BUNDLE_DIR,
  INLINE_COMPONENT_EXTRACT_BUNDLE_REL_POSIX,
  isInlineAiProviderSpec,
  writeInlineComponentExtractPromptArtifact,
} from '../module/inline-extract-wiring';
import { resolveEffectiveWiringPaths, filterReferencingFilesToEffectiveWiring } from '../../lib/resolve-effective-wiring-paths';
import {
  formatContaminationError,
  scanModuleContamination,
} from '../../lib/scan-module-contamination';

export interface ComponentExtractOptions {
  to: string;
  /** AI provider for module wiring removal. Uses CLI preferences or default if not set. */
  aiProvider?: string;
}

const LANGUAGE_MAP: Record<string, string> = {
  '.ts': 'typescript', '.tsx': 'typescript', '.js': 'javascript', '.jsx': 'javascript',
  '.mjs': 'javascript', '.cjs': 'javascript', '.go': 'go', '.py': 'python',
};

// @intent Extract component shell with module wiring stripped; temp-first for safe error recovery
export class ComponentExtractCommand extends CommandBase {
  private readonly componentPath: string;
  private readonly extractOptions: ComponentExtractOptions;
  /** Wiring files deferred when --ai-provider inline */
  private inlineWiringDeferred = 0;
  private inlineWiringPromptIndex = 0;

  constructor(options: GlobalOptions, componentPath: string, extractOptions: ComponentExtractOptions) {
    super(options);
    this.componentPath = componentPath;
    this.extractOptions = extractOptions;
  }

  getCommandName(): string {
    return 'component extract';
  }

  getTransactionId(): string {
    return `component-extract-${Date.now()}`;
  }

  async execute(): Promise<void> {
    await this.runPreflightChecks({
      requiresCleanGit: false,
      requiresLock: false,
      checkNodeVersion: false,
      requiresGitRepo: false,
    });

    const modeGuard = new ModeGuard();
    await modeGuard.requireWorkspaceMode(this.getCommandName());

    const workspaceRoot = path.resolve(process.cwd());
    const sourcePath = path.resolve(workspaceRoot, this.componentPath);
    const targetPath = path.resolve(workspaceRoot, this.extractOptions.to);

    if (!(await fs.pathExists(sourcePath))) {
      const msg = `Source path does not exist: ${sourcePath}`;
      OutputFormatter.error(msg);
      throw new Error(msg);
    }

    const thonnasPackagePath = path.join(sourcePath, 'thonnas-package.json');
    if (!(await fs.pathExists(thonnasPackagePath))) {
      const msg = `Source path does not contain thonnas-package.json: ${sourcePath}`;
      OutputFormatter.error(msg);
      throw new Error(msg);
    }

    const targetParent = path.dirname(targetPath);
    if (!(await fs.pathExists(targetParent))) {
      const msg = `Target parent directory does not exist: ${targetParent}`;
      OutputFormatter.error(msg);
      throw new Error(msg);
    }

    if (await fs.pathExists(targetPath)) {
      try {
        GitValidator.ensureCleanWorkingDirectoryAt(targetPath);
      } catch (err: any) {
        const msg =
          err?.message ||
          `Target must have a clean git working tree: ${targetPath}`;
        OutputFormatter.error(msg);
        throw new Error(msg);
      }
    }

    const componentKey = path.basename(sourcePath);
    const components = await discoverComponents(workspaceRoot);
    const component = components.find((c) => c.path === sourcePath);
    if (!component) {
      const msg = `Component at ${sourcePath} not found in workspace (run from workspace root with path under components/)`;
      OutputFormatter.error(msg);
      throw new Error(msg);
    }

    const modules = await discoverModules(component);
    const compPkg = await PackageParser.parseThonnasPackage(thonnasPackagePath, { strict: false });
    const wiringResolution = await resolveEffectiveWiringPaths(sourcePath, compPkg.thonnas ?? {});

    const contaminationHits = await scanModuleContamination({
      componentRoot: sourcePath,
      modulePath: compPkg.thonnas?.module_path,
      wiringResolution,
      requireCleanWiring: false,
    });
    if (contaminationHits.length > 0) {
      const msg = formatContaminationError(contaminationHits);
      OutputFormatter.error(msg);
      throw new Error(msg);
    }

    const allWiringRefs = await this.discoverWiringFilesForComponent(workspaceRoot, component, modules);
    const wiringRefs = filterReferencingFilesToEffectiveWiring(allWiringRefs, wiringResolution);

    if (this.options.verbose) {
      Logger.verbose(
        `[extract] Discovered ${modules.length} module(s), ${wiringRefs.length} effective wiring file(s) (${allWiringRefs.length} referencing file(s) before wiring filter)`,
      );
      if (wiringRefs.length === 0 && modules.length > 0) {
        Logger.verbose(
          '[extract] Wiring files are files that reference module names (all text files not in .gitignore/.thonnas-ignore, excluding binary extensions)',
        );
      }
    }

    // @intent --ai-provider flag now only selects `inline`; live AI resolves via host runtime
    const aiProvider = this.extractOptions.aiProvider ?? this.options.aiProvider;

    const extractTempDir = path.join(
      os.tmpdir(),
      `thonnas-component-extract-${componentKey}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    );
    await fs.ensureDir(extractTempDir);

    const cleanup = async (): Promise<void> => {
      try {
        if (extractTempDir && (await fs.pathExists(extractTempDir))) {
          await fs.remove(extractTempDir);
        }
      } catch (err) {
        Logger.debug(`Extract cleanup: ${(err as Error).message}`);
      }
    };

    try {
      this.inlineWiringDeferred = 0;
      this.inlineWiringPromptIndex = 0;
      await this.runExtractToTemp(workspaceRoot, sourcePath, extractTempDir, modules, wiringRefs, aiProvider);
      await this.copyTempToTarget(extractTempDir, targetPath);
      await this.normalizeThonnasPackage(targetPath);
    } catch (err) {
      await cleanup();
      throw err;
    }
    await cleanup();

    const successPayload: Record<string, unknown> = {
      source: sourcePath,
      target: targetPath,
    };
    if (this.inlineWiringDeferred > 0) {
      const tasksRel = path.posix.join(INLINE_COMPONENT_EXTRACT_BUNDLE_REL_POSIX, 'TASKS.md');
      successPayload.inline_wiring_deferred = this.inlineWiringDeferred;
      successPayload.inline_tasks_path = path.join(targetPath, tasksRel).replace(/\\/g, '/');
      successPayload.inline_prompts_dir = path
        .join(targetPath, INLINE_COMPONENT_EXTRACT_BUNDLE_REL_POSIX, 'prompts')
        .replace(/\\/g, '/');
    }

    if (this.options.json) {
      OutputFormatter.success('Component extracted', successPayload);
    } else if (!this.options.quiet) {
      OutputFormatter.success(`Component extracted from "${sourcePath}" to "${targetPath}"`);
    }

    if (this.inlineWiringDeferred > 0 && !this.options.json) {
      this.printInlineNextSteps(targetPath);
    } else if (this.inlineWiringDeferred > 0 && this.options.json && !this.options.quiet) {
      this.printInlineNextStepsToStderr(targetPath);
    }
  }

  // @intent Surface bundle paths after component extract deferred wiring
  private printInlineNextSteps(targetPath: string): void {
    const tasksAbs = path.resolve(targetPath, INLINE_COMPONENT_EXTRACT_BUNDLE_DIR, 'TASKS.md');
    const promptsAbs = path.resolve(targetPath, INLINE_COMPONENT_EXTRACT_BUNDLE_DIR, 'prompts');
    console.log('');
    console.log('NEXT STEPS');
    console.log('----------');
    console.log(`Execute every task in: ${tasksAbs}`);
    console.log(`Prompt files directory: ${promptsAbs}`);
    console.log('Place patched wiring files at the same paths inside the extracted component, or re-run with a live --ai-provider.');
    console.log('');
  }

  private printInlineNextStepsToStderr(targetPath: string): void {
    const tasksAbs = path.resolve(targetPath, INLINE_COMPONENT_EXTRACT_BUNDLE_DIR, 'TASKS.md');
    const promptsAbs = path.resolve(targetPath, INLINE_COMPONENT_EXTRACT_BUNDLE_DIR, 'prompts');
    console.error('');
    console.error('NEXT STEPS (inline wiring)');
    console.error('----------');
    console.error(`Execute every task in: ${tasksAbs}`);
    console.error(`Prompt files directory: ${promptsAbs}`);
    console.error('');
  }

  /** Union wiring files across all modules in the component (exclude root-level refs). */
  private async discoverWiringFilesForComponent(
    projectRoot: string,
    component: DiscoveredComponent,
    modules: DiscoveredModule[],
  ): Promise<ModuleReferencingFileEntry[]> {
    const seen = new Map<string, ModuleReferencingFileEntry>();
    for (const mod of modules) {
      const moduleShortName = path.basename(mod.path);
      const { referencingFiles } = await discoverModuleRelevantFiles(projectRoot, moduleShortName);
      for (const ref of referencingFiles) {
        if (ref.isRoot) continue;
        if (ref.componentName !== path.basename(component.path)) continue;
        if (!seen.has(ref.path)) seen.set(ref.path, ref);
      }
    }
    return Array.from(seen.values());
  }

  private async runExtractToTemp(
    workspaceRoot: string,
    sourcePath: string,
    tempPath: string,
    modules: DiscoveredModule[],
    wiringRefs: ModuleReferencingFileEntry[],
    aiProvider: string | undefined,
  ): Promise<void> {
    if (!this.options.quiet) {
      Logger.info('Copying component files to temp (respecting .gitignore and .thonnas-ignore)...');
    }

    await copyWithGitignore(sourcePath, tempPath, { thonnasIgnoreRoot: sourcePath });

    const compPkg = await PackageParser.parseThonnasPackage(
      path.join(sourcePath, 'thonnas-package.json'),
      { strict: false },
    );
    const pkgName = compPkg.name ?? `@thonnas/${path.basename(sourcePath)}`;
    const modulePath = compPkg.thonnas?.module_path;
    if (modulePath) {
      const modulesDir = path.join(tempPath, modulePath);
      if (await fs.pathExists(modulesDir)) {
        await fs.remove(modulesDir);
        if (!this.options.quiet) Logger.debug(`Removed module dir from temp: ${modulePath}`);
      }
      await fs.ensureDir(modulesDir);
      await fs.writeFile(path.join(modulesDir, '.gitkeep'), '', 'utf8');
    }

    if (wiringRefs.length > 0) {
      const ext = (p: string) => path.extname(p).toLowerCase();
      const lang = (p: string) => LANGUAGE_MAP[ext(p)] ?? 'typescript';
      const moduleShortNames = modules.map((m) => path.basename(m.path)).sort();

      if (isInlineAiProviderSpec(aiProvider ?? '')) {
        if (!this.options.quiet) {
          Logger.info(
            `Deferring ${wiringRefs.length} wiring file(s) (--ai-provider inline); see ${INLINE_COMPONENT_EXTRACT_BUNDLE_REL_POSIX} after copy.`,
          );
        }
        if (this.options.verbose) {
          Logger.verbose(`[extract] Modules (${modules.length}): ${moduleShortNames.join(', ')}`);
          Logger.verbose(`[extract] Wiring files (${wiringRefs.length}): ${wiringRefs.map((r) => r.relativePath.replace(/\\/g, '/')).join(', ')}`);
        }
        for (const ref of wiringRefs) {
          const tempFilePath = path.join(tempPath, ref.relativePath);
          if (!(await fs.pathExists(tempFilePath))) continue;

          const snapshot = await fs.readFile(tempFilePath, 'utf8');
          this.inlineWiringPromptIndex += 1;
          await writeInlineComponentExtractPromptArtifact({
            extractTempDir: tempPath,
            componentKey: path.basename(sourcePath),
            moduleShortNames,
            ref,
            fileContent: snapshot,
            pkgName,
            language: lang(tempFilePath),
            promptIndex: this.inlineWiringPromptIndex,
          });
          this.inlineWiringDeferred += 1;
          await fs.remove(tempFilePath);
          if (!this.options.quiet && !OutputFormatter.isJsonMode()) {
            Logger.info(
              `Inline AI provider: deferred wiring for ${ref.relativePath.replace(/\\/g, '/')} ` +
                `(prompt #${this.inlineWiringPromptIndex}; see ${INLINE_COMPONENT_EXTRACT_BUNDLE_REL_POSIX}/TASKS.md in extracted tree).`,
            );
          }
        }
      } else {
        // @intent Resolve the project's host AI provider (P10b); copy originals when none
        const providerInstance = await HostAiProvider.create(workspaceRoot, 'module_removal');
        if (!providerInstance) {
          Logger.warn(
            'Wiring files found but no AI provider configured; copied originals ' +
              '(run `thonnas init --ai-provider-lib <key>` or use --ai-provider inline).',
          );
        } else {
          const finalSpec = providerInstance.name;
          if (!this.options.quiet) {
            Logger.info(`Processing ${wiringRefs.length} wiring file(s) with AI (${finalSpec})...`);
          }
          if (this.options.verbose) {
            Logger.verbose(`[extract] Modules (${modules.length}): ${modules.map((m) => path.basename(m.path)).join(', ')}`);
            Logger.verbose(`[extract] Wiring files (${wiringRefs.length}): ${wiringRefs.map((r) => r.relativePath.replace(/\\/g, '/')).join(', ')}`);
          }
          const extractor = new AIModuleWiringExtractor(providerInstance);

          // Each wiring file is processed sequentially per module. Each AI call removes ONE module's
          // references; the result is written back and the next iteration reads that updated content.
          // So removals are cumulative (not overwriting) — module 1 removed, then module 2, etc.
          for (const ref of wiringRefs) {
            const tempFilePath = path.join(tempPath, ref.relativePath);
            if (!(await fs.pathExists(tempFilePath))) continue;

            let content = await fs.readFile(tempFilePath, 'utf8');
            for (const mod of modules) {
              // Use folder name (tm-auth) for symbol matching; package name (@thonnas/tm-auth) doesn't match imports
              const moduleShortName = path.basename(mod.path);
              if (this.options.verbose) {
                Logger.verbose(`[extract] Removing ${moduleShortName} from ${ref.relativePath} (${modules.length} modules total)`);
              }
              const result = await extractor.extractModuleWiringPatch({
                moduleName: moduleShortName,
                wiringFilePath: tempFilePath,
                language: lang(tempFilePath),
                componentPath: tempPath,
                aiProvider: finalSpec,
              });
              content = result.contentWithoutModule;
              await fs.writeFile(tempFilePath, content, 'utf8');
              // Next iteration: extractor reads updated file and removes next module
            }
          }
        }
      }
    }

    if (wiringRefs.length === 0 && modules.length > 0 && !this.options.quiet) {
      Logger.info(
        'No wiring files reference discovered modules; copied without AI removal (use --verbose to see discovery details).',
      );
    }
  }

  private async copyTempToTarget(tempPath: string, targetPath: string): Promise<void> {
    await fs.ensureDir(targetPath);
    const names = await fs.readdir(tempPath);
    for (const name of names) {
      const src = path.join(tempPath, name);
      const dest = path.join(targetPath, name);
      await fs.copy(src, dest, { overwrite: true });
    }
  }

  private async normalizeThonnasPackage(targetDir: string): Promise<void> {
    const pkgPath = path.join(targetDir, 'thonnas-package.json');
    if (!(await fs.pathExists(pkgPath))) return;
    const pkg = await fs.readJson(pkgPath);
    if (pkg.thonnas) {
      delete pkg.thonnas.monorepo_root;
      delete pkg.thonnas.workspace_path;
    }
    await fs.writeJson(pkgPath, pkg, { spaces: 2 });
  }
}

