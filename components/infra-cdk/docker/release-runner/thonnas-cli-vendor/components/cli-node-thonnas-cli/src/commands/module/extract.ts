/**
 * Module Extract Command — discover and copy a module from across workspace components.
 * Run from workspace root; --to is the module repo path (must be clean git).
 * Writes to a temp workspace first; on success copies to target so partial failure never leaves target dirty.
 * Dev-linked (symlinked/junction) components and modules are supported: discovery and fs read/copy follow symlinks.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import { CommandBase } from '../../lib/command-base';
import { ModeGuard } from '../../lib/mode-guard';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { GlobalOptions } from '../../lib/types';
import { discoverExactTmModuleReferences, discoverModuleRelevantFiles } from '../../lib/discovery';
import { copyWithGitignore } from '../../lib/copy-with-gitignore';
import { GitValidator } from '../../lib/git-validator';
import { ComponentBaselineCache, applyPatchToBaseline } from '../../lib/registry-baseline';
import { PackageParser } from '../../lib/package-parser';
import { AIModuleWiringExtractor } from '../../lib/ai-module-wiring-extractor';
import { ModuleRemover } from '../../lib/module-remover';
import { HostAiProvider, type HostWiringAiProvider } from '../../lib/ai-provider-host/host-ai-provider';
import { ModuleReferencingFileEntry } from '../../lib/discovery';
import { DiscoveredModule } from '../../lib/discovery';
import {
  INLINE_EXTRACT_BUNDLE_DIR,
  INLINE_EXTRACT_BUNDLE_REL_POSIX,
  isInlineAiProviderSpec,
  writeInlineWiringPromptArtifact,
} from './inline-extract-wiring';
import { validateAndFilterReferencingFiles } from '../../lib/scan-module-contamination';

export interface ModuleExtractOptions {
  /** Module repo path (absolute or relative to cwd); must be clean git working tree */
  to: string;
  /** AI provider for wiring removal (e.g. ollama, mock). Required when component wiring files exist. */
  aiProvider?: string;
}

const LANGUAGE_MAP: Record<string, string> = {
  '.ts': 'typescript', '.tsx': 'typescript', '.js': 'javascript', '.jsx': 'javascript',
  '.mjs': 'javascript', '.cjs': 'javascript', '.go': 'go', '.py': 'python',
};

// @intent Discover module across workspace components and copy module-owned files preserving module_path for install alignment
export class ModuleExtractCommand extends CommandBase {
  private readonly moduleName: string;
  private readonly extractOptions: ModuleExtractOptions;
  /** Count of component wiring files deferred when --ai-provider inline */
  private inlineWiringDeferred = 0;
  /** Monotonic index for inline prompt filenames within one extract run */
  private inlineWiringPromptIndex = 0;
  /** Wiring outputs created from filtered workspace files because baseline file was absent */
  private manualReviewWiringFiles: string[] = [];

  constructor(options: GlobalOptions, moduleName: string, extractOptions: ModuleExtractOptions) {
    super(options);
    this.moduleName = moduleName;
    this.extractOptions = extractOptions;
  }

  getCommandName(): string {
    return 'module extract';
  }

  getTransactionId(): string {
    return `module-extract-${this.moduleName}-${Date.now()}`;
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

    this.validateModuleName(this.moduleName);

    const workspaceRoot = path.resolve(process.cwd());
    const targetPath = path.resolve(process.cwd(), this.extractOptions.to);

    if (!(await fs.pathExists(workspaceRoot))) {
      const msg = `Workspace root does not exist: ${workspaceRoot}`;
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
          `Target module repo must have a clean git working tree: ${targetPath}`;
        OutputFormatter.error(msg);
        throw new Error(msg);
      }
    }

    const componentsDir = path.join(workspaceRoot, 'components');
    if (!(await fs.pathExists(componentsDir))) {
      const msg = `Components directory does not exist: ${componentsDir}`;
      OutputFormatter.error(msg);
      throw new Error(msg);
    }

    if (!this.options.quiet) {
      Logger.info(`Discovering module "${this.moduleName}" across components in ${componentsDir}...`);
    }

    const { referencingFiles: discoveredRefs, modules: discoveries } =
      await discoverModuleRelevantFiles(workspaceRoot, this.moduleName);

    const referencingFiles = await validateAndFilterReferencingFiles(
      workspaceRoot,
      discoveredRefs,
      false,
    );

    if (discoveries.length === 0) {
      const msg = `Module "${this.moduleName}" not found in any component under ${componentsDir}`;
      OutputFormatter.error(msg);
      throw new Error(msg);
    }

    const keepModules = this.computeKeepModules(discoveries);
    if (
      referencingFiles.length > 0 &&
      !isInlineAiProviderSpec(this.extractOptions.aiProvider ?? '') &&
      !(await HostAiProvider.create(workspaceRoot, 'wiring_extraction'))
    ) {
      const msg =
        'Component wiring files require AI to remove module references. ' +
        'Run `thonnas init --ai-provider-lib <key>` to configure a provider, or use --ai-provider inline.';
      OutputFormatter.error(msg);
      throw new Error(msg);
    }

    const extractTempDir = path.join(
      os.tmpdir(),
      `thonnas-extract-${this.moduleName}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    );
    await fs.ensureDir(extractTempDir);
    const baselineCache = new ComponentBaselineCache();

    const cleanup = async (): Promise<void> => {
      try {
        if (await fs.pathExists(extractTempDir)) {
          await fs.remove(extractTempDir);
        }
      } catch (err) {
        Logger.debug(`Extract cleanup: failed to remove temp dir: ${(err as Error).message}`);
      }
      await baselineCache.cleanup();
    };

    try {
      await this.runExtractToTemp(
        workspaceRoot,
        extractTempDir,
        discoveries,
        referencingFiles,
        keepModules,
        baselineCache,
      );
      await this.copyTempToTarget(extractTempDir, targetPath);
    } catch (err) {
      await cleanup();
      throw err;
    }
    await cleanup();

    const successPayload: Record<string, unknown> = {
      name: this.moduleName,
      target: targetPath,
      components: discoveries.map(d => d.parentComponent),
      componentTypes: [...new Set(discoveries.map(d => d.parentComponentType ?? 'custom'))],
    };
    if (this.inlineWiringDeferred > 0) {
      const tasksRel = path.posix.join(INLINE_EXTRACT_BUNDLE_REL_POSIX, 'TASKS.md');
      successPayload.inline_wiring_deferred = this.inlineWiringDeferred;
      successPayload.inline_tasks_path = path.join(targetPath, tasksRel).replace(/\\/g, '/');
      successPayload.inline_prompts_dir = path
        .join(targetPath, INLINE_EXTRACT_BUNDLE_REL_POSIX, 'prompts')
        .replace(/\\/g, '/');
    }
    if (this.manualReviewWiringFiles.length > 0) {
      successPayload.manual_review_required = true;
      successPayload.manual_review_wiring_files = this.manualReviewWiringFiles;
    }

    if (this.options.json) {
      OutputFormatter.success('Module extracted', successPayload);
    } else if (!this.options.quiet) {
      OutputFormatter.success(
        `Module "${this.moduleName}" extracted to "${targetPath}" ` +
        `(from ${discoveries.length} component(s))`,
      );
    }

    if (this.inlineWiringDeferred > 0 && !this.options.json) {
      this.printInlineNextSteps(targetPath);
    } else if (this.inlineWiringDeferred > 0 && this.options.json && !this.options.quiet) {
      // JSON mode emits a single success object; repeat NEXT STEPS on stderr for operators
      this.printInlineNextStepsToStderr(targetPath);
    }
  }

  // @intent Surface absolute paths for host AI after inline-deferred wiring extract
  private printInlineNextSteps(targetPath: string): void {
    const tasksAbs = path.resolve(targetPath, INLINE_EXTRACT_BUNDLE_DIR, 'TASKS.md');
    const promptsAbs = path.resolve(targetPath, INLINE_EXTRACT_BUNDLE_DIR, 'prompts');
    console.log('');
    console.log('NEXT STEPS');
    console.log('----------');
    console.log(`Execute every task in: ${tasksAbs}`);
    console.log(`Prompt files directory: ${promptsAbs}`);
    console.log('After wiring patches are ready, merge them into this module repo or re-run module extract with a live AI provider.');
    console.log('');
  }

  private printInlineNextStepsToStderr(targetPath: string): void {
    const tasksAbs = path.resolve(targetPath, INLINE_EXTRACT_BUNDLE_DIR, 'TASKS.md');
    const promptsAbs = path.resolve(targetPath, INLINE_EXTRACT_BUNDLE_DIR, 'prompts');
    console.error('');
    console.error('NEXT STEPS (inline wiring)');
    console.error('----------');
    console.error(`Execute every task in: ${tasksAbs}`);
    console.error(`Prompt files directory: ${promptsAbs}`);
    console.error('');
  }

  /**
   * Perform all extraction into the temp directory. No writes to targetPath.
   */
  private async runExtractToTemp(
    workspaceRoot: string,
    tempPath: string,
    discoveries: DiscoveredModule[],
    referencingFiles: ModuleReferencingFileEntry[],
    keepModules: string[],
    baselineCache: ComponentBaselineCache,
  ): Promise<void> {
    this.inlineWiringDeferred = 0;
    this.inlineWiringPromptIndex = 0;
    this.manualReviewWiringFiles = [];

    if (!this.options.quiet) {
      Logger.info('Creating module repo structure and copying module-owned files (respecting .gitignore and .thonnas-ignore)...');
    }

    const componentTypes: string[] = [];

    for (const mod of discoveries) {
      const componentFolderName = path.basename(mod.parentComponentPath);
      const relativeModulePath = path.relative(mod.parentComponentPath, mod.path);
      const targetModuleDir = path.join(tempPath, 'components', componentFolderName, relativeModulePath);
      await fs.ensureDir(path.dirname(targetModuleDir));
      await copyWithGitignore(mod.path, targetModuleDir, {
        gitignoreRoot: mod.parentComponentPath,
        thonnasIgnoreRoot: mod.path,
      });

      const componentType = mod.parentComponentType ?? 'custom';
      if (componentType && !componentTypes.includes(componentType)) {
        componentTypes.push(componentType);
      }
    }

    if (referencingFiles.length > 0 && !this.options.quiet) {
      Logger.info(`Processing ${referencingFiles.length} wiring file(s) (AI cleanup + registry baseline + patch)...`);
    }

    for (const ref of referencingFiles) {
      if (ref.isRoot) {
        const contentToWrite = await this.processRootReferencingFile(workspaceRoot, tempPath, ref, keepModules);
        if (contentToWrite === null) {
          continue;
        }
        const targetFile = path.join(tempPath, ref.relativePath);
        await fs.ensureDir(path.dirname(targetFile));
        await fs.writeFile(targetFile, contentToWrite, 'utf8');
        continue;
      }

      const compPkgPath = path.join(workspaceRoot, 'components', ref.componentName, 'thonnas-package.json');
      if (!(await fs.pathExists(compPkgPath))) {
        Logger.debug(`Skipping ${ref.path}: no thonnas-package.json at ${compPkgPath}`);
        continue;
      }
      const compPkg = await PackageParser.parseThonnasPackage(compPkgPath, { strict: false });
      if (!this.shouldProcessComponentReferencingFile(ref, compPkg.thonnas?.module_path, keepModules)) {
        continue;
      }
      const pkgName = compPkg.name;
      const version = compPkg.version;
      if (!pkgName || !version) {
        Logger.debug(`Skipping ${ref.path}: component package name/version missing`);
        continue;
      }

      const contentToWrite = await this.processComponentWiringFile(
        workspaceRoot,
        tempPath,
        ref,
        pkgName,
        version,
        keepModules,
        baselineCache,
      );
      if (contentToWrite === null) {
        continue;
      }
      const targetFile = path.join(tempPath, 'components', ref.componentName, ref.relativePath);
      await fs.ensureDir(path.dirname(targetFile));
      await fs.writeFile(targetFile, contentToWrite, 'utf8');
    }

    const optionalDeps: Record<string, string> = {};
    for (const mod of discoveries) {
      const componentFolderName = path.basename(mod.parentComponentPath);
      const compPkgPath = path.join(workspaceRoot, 'components', componentFolderName, 'thonnas-package.json');
      if (await fs.pathExists(compPkgPath)) {
        try {
          const p = await PackageParser.parseThonnasPackage(compPkgPath, { strict: false });
          if (p.name && p.version) optionalDeps[p.name] = p.version;
        } catch {
          // skip
        }
      }
    }

    const existingRootPath = path.join(tempPath, 'thonnas-package.json');
    let thonnasPackage: Record<string, unknown> = this.buildExtractedModulePackage(discoveries, componentTypes);
    if (await fs.pathExists(existingRootPath)) {
      const existing = await fs.readJson(existingRootPath);
      thonnasPackage = { ...existing, ...thonnasPackage };
    }
    if (Object.keys(optionalDeps).length > 0) {
      (thonnasPackage as any).optionalDependencies = {
        ...((thonnasPackage as any).optionalDependencies || {}),
        ...optionalDeps,
      };
    }

    await fs.writeJson(path.join(tempPath, 'thonnas-package.json'), thonnasPackage, { spaces: 2 });

    const compatibilityMeta = {
      module: this.moduleName,
      keep_modules: keepModules,
      discovered_in: discoveries.map(d => ({
        component: d.parentComponent,
        component_type: d.parentComponentType ?? 'custom',
      })),
      manual_review_wiring_files: this.manualReviewWiringFiles,
      extracted_at: new Date().toISOString(),
    };

    await fs.writeJson(
      path.join(tempPath, 'component-compatibility.json'),
      compatibilityMeta,
      { spaces: 2 },
    );
  }

  // @intent Preserve original module package metadata plus direct dependencies
  private buildExtractedModulePackage(
    discoveries: DiscoveredModule[],
    componentTypes: string[],
  ): Record<string, unknown> {
    const firstPackage = discoveries[0]?.package
      ? JSON.parse(JSON.stringify(discoveries[0].package))
      : {};
    const dependencies: Record<string, string> = {};
    for (const mod of discoveries) {
      Object.assign(dependencies, this.getPackageDependencies(mod.package));
    }

    const thonnasPackage: Record<string, unknown> = {
      ...firstPackage,
      name: (firstPackage as any).name ?? `@thonnas/${this.moduleName}`,
      version: (firstPackage as any).version ?? discoveries[0]?.version ?? '0.0.1',
      thonnas: {
        ...((firstPackage as any).thonnas || {}),
        package_type: 'module',
        installs_into_component_types: componentTypes,
      },
    };

    if (Object.keys(dependencies).length > 0) {
      thonnasPackage.dependencies = dependencies;
    }

    return thonnasPackage;
  }

  /**
   * Full workflow for one kept component file: AI clean → patch → fetch baseline → apply patch.
   * With --ai-provider inline, skips live AI and returns null after writing prompt + TASKS entry.
   */
  private async processComponentWiringFile(
    workspaceRoot: string,
    extractTempDir: string,
    ref: ModuleReferencingFileEntry,
    pkgName: string,
    version: string,
    keepModules: string[],
    baselineCache: ComponentBaselineCache,
  ): Promise<string | null> {
    const baseline = await this.fetchBaselineOrEmpty(baselineCache, pkgName, version, ref.relativePath);
    const providerString = this.extractOptions.aiProvider ?? '';

    const workspaceWiringContent = await fs.readFile(ref.path, 'utf8');
    const discoveredModules = discoverExactTmModuleReferences(workspaceWiringContent);
    const removeModules = discoveredModules.filter((moduleName) => !keepModules.includes(moduleName));

    if (isInlineAiProviderSpec(providerString)) {
      const ext = path.extname(ref.path).toLowerCase();
      const language = LANGUAGE_MAP[ext] ?? 'typescript';
      this.inlineWiringPromptIndex += 1;
      await writeInlineWiringPromptArtifact({
        extractTempDir,
        moduleName: this.moduleName,
        ref,
        baselineContent: baseline.content,
        baselineMissing: baseline.missing,
        workspaceWiringContent,
        keepModules,
        removeModules,
        pkgName,
        pkgVersion: version,
        language,
        promptIndex: this.inlineWiringPromptIndex,
      });
      this.inlineWiringDeferred += 1;
      if (!this.options.quiet && !OutputFormatter.isJsonMode()) {
        Logger.info(
          `Inline AI provider: deferred wiring for ${ref.componentName}/${ref.relativePath} ` +
            `(prompt #${this.inlineWiringPromptIndex}; see ${INLINE_EXTRACT_BUNDLE_REL_POSIX}/TASKS.md in module repo after copy).`,
        );
      }
      return null;
    }

    const providerInstance = await this.resolveWiringProvider(workspaceRoot, ref.relativePath);
    const filtered = await this.filterWorkspaceWiringFile(workspaceRoot, ref, keepModules, removeModules);

    if (baseline.missing) {
      this.markManualReview(ref);
      this.validateExtractedWiringContent(ref, filtered, filtered, keepModules);
      return filtered;
    }

    const componentPath = path.join(workspaceRoot, 'components', ref.componentName);
    const ext = path.extname(ref.path).toLowerCase();
    const language = LANGUAGE_MAP[ext] ?? 'typescript';

    const extractor = new AIModuleWiringExtractor(providerInstance);
    const result = await extractor.extractModuleWiringPatch({
      moduleName: this.moduleName,
      moduleNames: keepModules,
      wiringFilePath: ref.path,
      wiringFileContent: filtered,
      baselineContent: baseline.content,
      language,
      componentPath,
      aiProvider: providerInstance.name,
    });

    if (!result.patchContent) {
      throw new Error(`AI did not produce a wiring patch for ${ref.relativePath}.`);
    }

    const normalizedRelative = ref.relativePath.replace(/\\/g, '/');
    const patchedContent = await applyPatchToBaseline(
      baseline.content,
      result.patchContent,
      normalizedRelative,
    );
    this.validateExtractedWiringContent(ref, patchedContent, filtered, keepModules);
    return patchedContent;
  }

  // @intent Filter root-level module references without copying workspace composition
  private async processRootReferencingFile(
    workspaceRoot: string,
    extractTempDir: string,
    ref: ModuleReferencingFileEntry,
    keepModules: string[],
  ): Promise<string | null> {
    const providerString = this.extractOptions.aiProvider ?? '';

    const workspaceWiringContent = await fs.readFile(ref.path, 'utf8');
    const discoveredModules = discoverExactTmModuleReferences(workspaceWiringContent);
    const removeModules = discoveredModules.filter((moduleName) => !keepModules.includes(moduleName));

    if (isInlineAiProviderSpec(providerString)) {
      const ext = path.extname(ref.path).toLowerCase();
      const language = LANGUAGE_MAP[ext] ?? 'typescript';
      this.inlineWiringPromptIndex += 1;
      await writeInlineWiringPromptArtifact({
        extractTempDir,
        moduleName: this.moduleName,
        ref: { ...ref, componentName: ref.componentName || 'root' },
        baselineContent: '',
        baselineMissing: true,
        workspaceWiringContent,
        keepModules,
        removeModules,
        pkgName: 'workspace-root',
        pkgVersion: '',
        language,
        promptIndex: this.inlineWiringPromptIndex,
      });
      this.inlineWiringDeferred += 1;
      return null;
    }

    await this.resolveWiringProvider(workspaceRoot, ref.relativePath);
    const filtered = await this.filterWorkspaceWiringFile(workspaceRoot, ref, keepModules, removeModules);
    this.markManualReview(ref);
    this.validateExtractedWiringContent(ref, filtered, filtered, keepModules);
    return filtered;
  }

  // @intent Treat absent registry files as empty baselines requiring review
  private async fetchBaselineOrEmpty(
    baselineCache: ComponentBaselineCache,
    pkgName: string,
    version: string,
    relativePath: string,
  ): Promise<{ content: string; missing: boolean }> {
    try {
      return {
        content: await baselineCache.readFile(pkgName, version, relativePath),
        missing: false,
      };
    } catch (err: any) {
      if (this.isMissingBaselineFileError(err)) {
        Logger.warn(
          `Registry baseline file missing for ${pkgName}@${version}:${relativePath}; using filtered workspace wiring and marking manual review.`,
        );
        return { content: '', missing: true };
      }
      const msg =
        `Cannot extract wiring file "${relativePath}" without a clean component baseline.\n` +
        `Owning component ${pkgName}@${version} must be published to the Thonnas package registry.\n` +
        `(Registry fetch failed: ${err?.message ?? err})\n` +
        `Publish the component first, or remove this wiring file from the workspace before extracting.`;
      OutputFormatter.error(msg);
      throw new Error(msg);
    }
  }

  // @intent Distinguish missing files from unreachable registry/package failures
  private isMissingBaselineFileError(err: any): boolean {
    const message = String(err?.message ?? err);
    return message.includes('File not found in package:') || message.includes('Baseline file not found:');
  }

  // @intent Resolve the project's host AI provider for wiring cleanup (P10b)
  private async resolveWiringProvider(
    workspaceRoot: string,
    relativePath: string,
  ): Promise<HostWiringAiProvider> {
    const provider = await HostAiProvider.create(workspaceRoot, 'wiring_extraction');
    if (!provider) {
      throw new Error(
        `AI provider required for wiring extraction. Run \`thonnas init --ai-provider-lib <key>\` ` +
          `or use --ai-provider inline. (file "${relativePath}")`,
      );
    }
    return provider;
  }

  // @intent Strip unrelated tm-module wiring before deriving module-specific patches
  private async filterWorkspaceWiringFile(
    workspaceRoot: string,
    ref: ModuleReferencingFileEntry,
    keepModules: string[],
    removeModules: string[],
  ): Promise<string> {
    if (removeModules.length === 0) {
      return fs.readFile(ref.path, 'utf8');
    }
    const remover = await ModuleRemover.create(workspaceRoot);
    const result = await remover.cleanFile(ref.path, {
      removeModules,
      keepModules,
    });
    return result.cleanedContent;
  }

  // @intent Reject extracted wiring that leaks unrelated tm-module refs
  private validateExtractedWiringContent(
    ref: ModuleReferencingFileEntry,
    content: string,
    filteredWorkspaceContent: string,
    keepModules: string[],
  ): void {
    const keep = new Set(keepModules);
    const refs = discoverExactTmModuleReferences(content);
    const unexpected = refs.filter((moduleName) => !keep.has(moduleName));
    if (unexpected.length > 0) {
      throw new Error(
        `Extracted wiring "${this.formatRef(ref)}" still references unrelated module(s): ${unexpected.join(', ')}`,
      );
    }

    const expectedRefs = discoverExactTmModuleReferences(filteredWorkspaceContent)
      .filter((moduleName) => keep.has(moduleName));
    const missing = expectedRefs.filter((moduleName) => !refs.includes(moduleName));
    if (missing.length > 0) {
      throw new Error(
        `Extracted wiring "${this.formatRef(ref)}" is missing required module reference(s): ${missing.join(', ')}`,
      );
    }
  }

  // @intent Track files produced without a registry baseline for operator review
  private markManualReview(ref: ModuleReferencingFileEntry): void {
    const display = this.formatRef(ref);
    if (!this.manualReviewWiringFiles.includes(display)) {
      this.manualReviewWiringFiles.push(display);
    }
  }

  // @intent Format wiring paths consistently in errors and metadata
  private formatRef(ref: ModuleReferencingFileEntry): string {
    const rel = ref.relativePath.replace(/\\/g, '/');
    return ref.isRoot ? rel : `components/${ref.componentName}/${rel}`;
  }

  // @intent Skip wiring discovered inside unrelated module-owned subtrees
  private shouldProcessComponentReferencingFile(
    ref: ModuleReferencingFileEntry,
    modulePath: string | undefined,
    keepModules: string[],
  ): boolean {
    const owningModule = this.getModuleOwnerFromRelativePath(ref.relativePath, modulePath);
    if (!owningModule) {
      return true;
    }
    const shouldKeep = keepModules.includes(owningModule);
    if (!shouldKeep) {
      Logger.debug(
        `Skipping ${this.formatRef(ref)}: owned by unrelated module "${owningModule}" ` +
          `(keep modules: ${keepModules.join(', ')})`,
      );
    }
    return shouldKeep;
  }

  // @intent Classify paths under component module_path as module-owned
  private getModuleOwnerFromRelativePath(relativePath: string, modulePath: string | undefined): string | null {
    const normalizedModulePath = this.normalizePackageRelativePath(modulePath);
    if (!normalizedModulePath) {
      return null;
    }

    const normalizedRelativePath = this.normalizePackageRelativePath(relativePath);
    const modulePathPrefix = `${normalizedModulePath}/`;
    if (!normalizedRelativePath.startsWith(modulePathPrefix)) {
      return null;
    }

    const [moduleId] = normalizedRelativePath.slice(modulePathPrefix.length).split('/');
    return moduleId || null;
  }

  // @intent Normalize package metadata paths for generic ownership checks
  private normalizePackageRelativePath(value: string | undefined): string {
    if (!value) {
      return '';
    }
    const normalized = path.posix.normalize(value.replace(/\\/g, '/'));
    return normalized === '.' ? '' : normalized.replace(/^\/+|\/+$/g, '');
  }

  // @intent Keep only target module plus direct module dependencies
  private computeKeepModules(discoveries: DiscoveredModule[]): string[] {
    const keep = new Set<string>([this.moduleName]);
    for (const mod of discoveries) {
      for (const dependencyName of Object.keys(this.getPackageDependencies(mod.package))) {
        const dependencyModule = this.dependencyPackageToModuleName(dependencyName);
        if (dependencyModule) {
          keep.add(dependencyModule);
        }
      }
    }
    return [this.moduleName, ...[...keep].filter((moduleName) => moduleName !== this.moduleName).sort()];
  }

  // @intent Read direct dependencies from parsed thonnas package metadata
  private getPackageDependencies(pkg: unknown): Record<string, string> {
    const dependencies = (pkg as any)?.dependencies;
    if (!dependencies || typeof dependencies !== 'object' || Array.isArray(dependencies)) {
      return {};
    }
    return { ...dependencies };
  }

  // @intent Convert @thonnas/tm-* dependency package names to module names
  private dependencyPackageToModuleName(packageName: string): string | null {
    if (packageName.startsWith('@thonnas/tm-')) {
      return packageName.replace(/^@thonnas\//, '');
    }
    if (packageName.startsWith('tm-')) {
      return packageName;
    }
    return null;
  }

  /**
   * Copy contents of temp dir into target. Target may already exist (e.g. existing module repo).
   */
  private async copyTempToTarget(tempPath: string, targetPath: string): Promise<void> {
    await fs.ensureDir(targetPath);
    const names = await fs.readdir(tempPath);
    const list = Array.isArray(names) ? names : [];
    for (const name of list) {
      const src = path.join(tempPath, name);
      const dest = path.join(targetPath, name);
      await fs.copy(src, dest, { overwrite: true });
    }
  }

  /**
   * Validate module name: must start with tm- prefix.
   */
  private validateModuleName(name: string): void {
    if (!name || name.trim().length === 0) {
      throw new Error('Module name is required.');
    }
    if (!name.startsWith('tm-')) {
      throw new Error(
        `Module name must start with "tm-" prefix. Got: "${name}". ` +
        `Example: tm-${name}`,
      );
    }
  }
}

