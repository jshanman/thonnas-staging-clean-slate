/**
 * Patch Applier with Three-Tiered Application
 * 
 * Tier 1: Git Apply (Clean)
 * Tier 2: Git Apply with 3-Way Merge
 * Tier 3: AI/Manual Required (Phase 6)
 */

import * as path from 'path';
import * as fs from 'fs-extra';
import * as os from 'os';
import { exec } from 'child_process';
import { isDeepStrictEqual, promisify } from 'util';
import chalk from 'chalk';
import { Logger } from './logger';
import { FileOperations } from './file-operations';
import { PatchFile, PatchApplicationResult, GitApplyResult } from './types/patch';
import { SafeSandboxedWriter } from './sandboxed-writer';
import { randomUUID } from 'crypto';
import { isAiReady } from './ai-provider-host/ai-ready';
import { isAiDebugEnabled } from './ai-provider-host/ai-debug';
import { HostPatchMerger, PatchMergeResult } from './ai-provider-host/host-merge';
import {
  INLINE_INSTALL_MERGE_BUNDLE_REL_POSIX,
  INLINE_MERGE_DEFERRED_ERROR_PREFIX,
  writeInlineMergePromptArtifact,
} from './install-inline-merge';
import {
  ensureFileUsesLfIfNeeded,
  normalizeTextToLf,
  shouldNormalizePatchTextToLf,
} from './text-eol';
import {
  isAdditiveWiringTarget,
  runAdditiveContextVerify,
} from './additive-context-verify';
import { classifyGitApplyError } from './git-apply-error';

const execAsync = promisify(exec);

/** Manifest JSON that must remain parseable after install; not tsconfig (comments). */
const STRICT_JSON_BASENAMES = new Set([
  'package.json',
  'package-lock.json',
  'thonnas-package.json',
  'thonnas-events.json',
  'thonnas-infra.json',
  'thonnas-config.json',
  'thonnas-cicd.json',
  'thonnas-secrets.json',
]);

export interface PatchApplierAIOptions {
  packageName?: string;
  componentName?: string;
  disableHostMerge?: boolean;
  inline?: boolean;
  /** Max post-merge verify retries (overrides prefs/env). */
  patchMergeVerifyMaxRetries?: number;
  /** Post-merge verify timeout seconds (overrides prefs/env). */
  patchMergeVerifyTimeoutSecs?: number;
  /** Skip Tier-4 AI validation after host merge. */
  skipAiValidation?: boolean;
  /** Installing module thonnas-package.json (module verify takes precedence). */
  moduleManifestPath?: string;
  /** Propagate CLI --debug into host AI debug trails. */
  debug?: boolean;
}

/**
 * Structural merger contract the applier's tier-3 path consumes. Host
 * `HostPatchMerger` implements this so the applier stays decoupled from runtime details.
 */
export interface PatchMerger {
  isAvailable(): Promise<boolean>;
  mergePatch(params: {
    filePath: string;
    patchContent: string;
    moduleName: string;
    componentName: string;
    customizations?: string[];
    verifyCommand?: string;
    moduleManifestPath?: string;
    patchMergeVerifyMaxRetries?: number;
    patchMergeVerifyTimeoutSecs?: number;
    skipAiValidation?: boolean;
  }): Promise<PatchMergeResult>;
}

export class PatchApplier {
  private fileOps: FileOperations;
  private projectRoot: string;
  private tempDir: string;
  private sandboxBaseDir: string;
  private verbose: boolean;
  private aiMergerInit?: Promise<PatchMerger | undefined>;
  private aiConfig: {
    packageName?: string;
    componentName?: string;
    disableHostMerge: boolean;
    inline: boolean;
    patchMergeVerifyMaxRetries?: number;
    moduleManifestPath?: string;
    patchMergeVerifyTimeoutSecs?: number;
    skipAiValidation?: boolean;
    debug?: boolean;
  };
  private aiAvailabilityChecked = false;
  private aiAvailable = false;
  /** Count of patches deferred to inline AI prompts in this run. */
  private inlineMergeCount = 0;
  /** Ordinal for stable inline prompt file naming across patches. */
  private inlineMergeIndex = 0;
  /** Absolute path of the inline TASKS.md once any inline prompt is written. */
  private inlineMergeTasksPathValue?: string;

  constructor(projectRoot?: string, verbose: boolean = false, aiOptions?: PatchApplierAIOptions) {
    this.projectRoot = projectRoot || process.cwd();
    this.fileOps = new FileOperations();
    // @intent One folder per applier: applyPatches removes it when done, and a folder shared by every applier on the machine let one
    // run delete another's patch files or fail with ENOTEMPTY
    this.tempDir = path.join(os.tmpdir(), `thonnas-patches-${randomUUID()}`);
    this.sandboxBaseDir = path.join(this.projectRoot, '.thonnas', 'cache', 'sandboxes');
    this.verbose = verbose;

    this.aiConfig = {
      packageName: aiOptions?.packageName,
      componentName: aiOptions?.componentName,
      disableHostMerge: aiOptions?.disableHostMerge ?? false,
      inline: aiOptions?.inline ?? false,
      patchMergeVerifyMaxRetries: aiOptions?.patchMergeVerifyMaxRetries,
      moduleManifestPath: aiOptions?.moduleManifestPath,
      patchMergeVerifyTimeoutSecs: aiOptions?.patchMergeVerifyTimeoutSecs,
      skipAiValidation: aiOptions?.skipAiValidation,
      debug: aiOptions?.debug,
    };
  }

  /** Number of patches deferred to inline AI prompts (0 unless inline mode). */
  get inlineMergeDeferred(): number {
    return this.inlineMergeCount;
  }

  /** Absolute path of the inline TASKS.md, or undefined if nothing was deferred. */
  get inlineMergeTasksPath(): string | undefined {
    return this.inlineMergeTasksPathValue;
  }

  // @intent Lazy init of the host AI merge tier (only AI backend after P10b/S2)
  private async getAiMerger(): Promise<PatchMerger | undefined> {
    if (!this.aiMergerInit) {
      this.aiMergerInit = this.initMerger().catch((err) => {
        Logger.warn(`AI patch merger failed to initialize: ${(err as Error).message}`);
        return undefined;
      });
    }
    return await this.aiMergerInit;
  }

  // @intent Host runtime is the sole AI merge tier; available only when AI-ready
  private async initMerger(): Promise<PatchMerger | undefined> {
    if (!isAiReady(this.projectRoot)) {
      return undefined;
    }
    return HostPatchMerger.create(this.projectRoot, {
      // Logger DEBUG is set in preAction/CommandBase when --debug is passed
      debug: isAiDebugEnabled({ debug: this.aiConfig.debug }),
    }).catch((err) => {
      Logger.warn(`Host AI merger unavailable: ${(err as Error).message}`);
      return undefined;
    });
  }

  /**
   * Applies patches using three-tiered approach
   * @param patchFiles - List of patch files to apply
   * @param patchContents - Map of patch file paths to their content
   * @param versionIntent - High-level intent for this version
   * @returns Array of application results
   */
  async applyPatches(
    patchFiles: PatchFile[],
    patchContents: Map<string, string>,
    versionIntent: string
  ): Promise<PatchApplicationResult[]> {
    const results: PatchApplicationResult[] = [];

    // Ensure temp directory exists
    await fs.ensureDir(this.tempDir);

    // @intent Show detailed header and intent only in verbose mode
    if (this.verbose) {
      Logger.info(`\n${'='.repeat(80)}`);
      Logger.info('📋 PATCH APPLICATION (AUTOMATIC MODE)');
      Logger.info('='.repeat(80));
      Logger.info(`\nProcessing ${patchFiles.length} file(s)...\n`);

      // Display version-level intent
      if (versionIntent) {
        Logger.info(chalk.cyan('📝 Version Intent:'));
        Logger.info(chalk.dim(this.truncateIntent(versionIntent)));
        Logger.info('');
      }
    }

    // Process each patch file
    for (let i = 0; i < patchFiles.length; i++) {
      const patchFile = patchFiles[i];
      const patchContent = patchContents.get(patchFile.patch_file) || '';

      // @intent Show per-patch details only in verbose mode
      if (this.verbose) {
        Logger.info(`\n${chalk.yellow(`[${i + 1}/${patchFiles.length}]`)} ${chalk.bold(patchFile.target_path)}`);
        Logger.info(chalk.dim(`  Operation: ${patchFile.operation}`));

        if (patchFile.ai_hints && patchFile.ai_hints.length > 0) {
          Logger.info(chalk.dim(`  Hints: ${patchFile.ai_hints.join(', ')}`));
        }
      }

      const result = await this.applySinglePatch(patchFile, patchContent);
      results.push(result);

      // @intent Show per-patch results only in verbose mode
      if (this.verbose) {
        if (result.status === 'success') {
          Logger.info(chalk.green(`  ✓ Applied successfully (${result.method})`));
        } else if (result.status === 'conflict') {
          Logger.warn(chalk.yellow(`  ⚠ Applied with conflicts (${result.method})`));
        } else if (result.status === 'requires_ai') {
          Logger.warn(chalk.yellow(`  ⚠ Requires AI assistance (Phase 6)`));
        } else {
          Logger.error(chalk.red(`  ✗ Failed: ${result.error}`));
        }
      } else {
        // @intent In non-verbose mode, only show warnings and errors
        if (result.status === 'conflict') {
          Logger.warn(`  ⚠ ${patchFile.target_path}: Applied with conflicts`);
        } else if (result.status === 'requires_ai') {
          Logger.warn(`  ⚠ ${patchFile.target_path}: Requires AI assistance`);
        } else if (result.status === 'failed') {
          Logger.error(`  ✗ ${patchFile.target_path}: ${result.error}`);
        }
      }
    }

    // @intent Always show summary regardless of verbose mode
    if (this.verbose) {
      Logger.info(`\n${'='.repeat(80)}`);
      Logger.info('✅ PATCH APPLICATION COMPLETE');
      Logger.info('='.repeat(80));
    }
    
    Logger.info(`\nTotal files: ${results.length}`);
    Logger.info(`  - Success: ${results.filter(r => r.status === 'success').length}`);
    Logger.info(`  - Conflicts: ${results.filter(r => r.status === 'conflict').length}`);
    Logger.info(`  - Requires AI: ${results.filter(r => r.status === 'requires_ai').length}`);
    Logger.info(`  - Failed: ${results.filter(r => r.status === 'failed').length}`);
    Logger.info('');

    // Cleanup temp directory
    await fs.remove(this.tempDir);

    return results;
  }

  /**
   * Applies a single patch using tiered approach
   * @param patchFile - Patch file metadata
   * @param patchContent - Patch content (git diff format)
   * @returns Application result
   */
  private async applySinglePatch(
    patchFile: PatchFile,
    patchContent: string
  ): Promise<PatchApplicationResult> {
    const targetPath = patchFile.target_path;
    const fullPath = path.join(this.projectRoot, targetPath);
    const snapshot = await this.snapshotWorkingTreeFile(fullPath);

    // @intent Dual-write hosts already contain module files; identical create is a no-op
    if (patchFile.operation === 'create' && snapshot.existed) {
      const extracted = this.extractContentFromNewFilePatch(patchContent);
      if (
        extracted !== null &&
        this.patchedContentMatches(snapshot.content ?? '', extracted, targetPath)
      ) {
        Logger.debug(`Create patch already present for ${targetPath}`);
        return {
          success: true,
          file_path: targetPath,
          patch_file: patchFile.patch_file,
          operation: patchFile.operation,
          applied: true,
          status: 'success',
          method: 'already-present',
        };
      }
    }

    // Tier 1: Try clean git apply
    Logger.debug(`Tier 1: Trying git apply for ${targetPath}...`);
    const tier1Result = await this.tryGitApply(patchContent, targetPath);
    
    if (tier1Result.success) {
      return this.finalizeSuccessfulApply(
        patchFile,
        targetPath,
        fullPath,
        'git-apply',
        snapshot,
      );
    }

    // @intent Stacked modules: splice add-only hunks before 3way can mark the file
    const additivePreimageEarly = snapshot.existed ? (snapshot.content ?? '') : null;
    if (additivePreimageEarly !== null) {
      const earlyAdditive = await this.tryApplyAdditiveContextPatch(
        patchFile,
        patchContent,
        fullPath,
        targetPath,
      );
      if (earlyAdditive) {
        const earlyResult = await this.finalizeAdditiveContextWithVerify(
          earlyAdditive,
          patchFile,
          patchContent,
          fullPath,
          targetPath,
          additivePreimageEarly,
        );
        if (earlyResult.success) {
          return earlyResult;
        }
      }
    }

    // Tier 2: Try 3-way merge
    Logger.debug(`Tier 1 failed. Tier 2: Trying git apply --3way for ${targetPath}...`);
    const preimage = await this.snapshotWorkingTreeFile(fullPath);
    const tier2Result = await this.tryGitApply3Way(patchContent, targetPath);
    const hasConflicts = (await fs.pathExists(fullPath)) && (await this.checkForConflicts(fullPath));

    // @intent Revert 3-way marker writes so AI merge sees a clean preimage
    if (hasConflicts) {
      await this.revertThreeWayConflictWrite(fullPath, targetPath, preimage);
      const afterConflictAdditive = await this.tryApplyAdditiveContextPatch(
        patchFile,
        patchContent,
        fullPath,
        targetPath,
      );
      if (afterConflictAdditive && preimage.content !== null) {
        const afterConflictResult = await this.finalizeAdditiveContextWithVerify(
          afterConflictAdditive,
          patchFile,
          patchContent,
          fullPath,
          targetPath,
          preimage.content,
        );
        if (afterConflictResult.success) {
          return afterConflictResult;
        }
      }
      return this.escalateRevertedThreeWayToAiMerge({
        patchFile,
        patchContent,
        targetPath,
        fullPath,
      });
    }

    if (tier2Result.success) {
      return this.finalizeSuccessfulApply(
        patchFile,
        targetPath,
        fullPath,
        'git-apply-3way',
        snapshot,
      );
    }

    // Tier 3: Failed - classify the failure type
    Logger.debug(`Tier 2 failed. Analyzing failure type...`);
    
    // @intent Distinguish between format errors and context mismatches
    const errorType = tier1Result.errorType || tier2Result.errorType || 'unknown';
    
    if (errorType === 'format' || errorType === 'path' || errorType === 'corrupt') {
      // @intent Critical patch format error - this is a bug in patch generation, not a merge issue
      return {
        success: false,
        file_path: targetPath,
        patch_file: patchFile.patch_file,
        operation: patchFile.operation,
        applied: false,
        status: 'failed',
        method: 'none',
        error: `Patch format error: ${tier1Result.error || tier2Result.error}`,
      };
    }

    // @intent For create operations: try direct write when git apply fails (e.g. parent dirs, path issues)
    if (patchFile.operation === 'create' && !(await fs.pathExists(fullPath))) {
      const extracted = this.extractContentFromNewFilePatch(patchContent);
      if (extracted !== null) {
        await fs.ensureDir(path.dirname(fullPath));
        const content = shouldNormalizePatchTextToLf(targetPath)
          ? normalizeTextToLf(extracted)
          : extracted;
        await fs.writeFile(fullPath, content, 'utf-8');
        Logger.debug(`Direct write (create) succeeded for ${targetPath}`);
        return this.finalizeSuccessfulApply(
          patchFile,
          targetPath,
          fullPath,
          'direct-create',
          snapshot,
        );
      }
    }

    const additivePreimage = (await fs.pathExists(fullPath))
      ? await fs.readFile(fullPath, 'utf-8')
      : null;
    const additiveResult = await this.tryApplyAdditiveContextPatch(patchFile, patchContent, fullPath, targetPath);
    if (additiveResult && additivePreimage !== null) {
      return this.finalizeAdditiveContextWithVerify(
        additiveResult,
        patchFile,
        patchContent,
        fullPath,
        targetPath,
        additivePreimage,
      );
    }

    if (this.isLockFilePatch(patchFile)) {
      return {
        success: false,
        file_path: targetPath,
        patch_file: patchFile.patch_file,
        operation: patchFile.operation,
        applied: false,
        status: 'failed',
        method: 'manual',
        error:
          `Lockfile patch could not be applied automatically for ${targetPath}. ` +
          'Regenerate or reconcile this lockfile with the appropriate package manager instead of using AI merge.',
        warnings: ['Lockfiles are not AI-merged by default. Regenerate/reconcile with the package manager.'],
      };
    }

    // @intent Inline mode: defer the merge to the host AI session via a prompt file
    if (this.aiConfig.inline && (await this.shouldEmitInlineMerge(patchFile, errorType, fullPath))) {
      const inlineResult = await this.emitInlineMerge({
        patchFile,
        patchContent,
        targetPath,
        fullPath,
      });
      if (inlineResult) {
        return inlineResult;
      }
    }

    // @intent Context mismatch or other errors - requires AI/manual intervention
    if (this.shouldAttemptAiMerge(patchFile, errorType)) {
      const aiResult = await this.tryAiMerge({
        patchFile,
        patchContent,
        targetPath,
        fullPath,
      });

      if (aiResult) {
        return aiResult;
      }
    }

    return {
      success: false,
      file_path: targetPath,
      patch_file: patchFile.patch_file,
      operation: patchFile.operation,
      applied: false,
      status: 'requires_ai',
      method: 'manual',
      error: tier2Result.error || 'Patch application failed, requires AI assistance',
    };
  }

  /**
   * Extract file content from a "new file" git diff patch.
   * Returns null if patch is not a valid new-file format.
   */
  private extractContentFromNewFilePatch(patchContent: string): string | null {
    if (!patchContent.includes('new file mode') || !patchContent.includes('--- /dev/null')) {
      return null;
    }
    const lines = patchContent.split(/\r?\n/);
    let inHunk = false;
    const contentLines: string[] = [];
    for (const line of lines) {
      if (line.match(/^@@ -0,0 \+1,\d+ @@/)) {
        inHunk = true;
        continue;
      }
      if (inHunk) {
        if (line.startsWith('+') && !line.startsWith('+++')) {
          contentLines.push(line.slice(1));
        } else {
          break;
        }
      }
    }
    return contentLines.length > 0 ? normalizeTextToLf(contentLines.join('\n')) : null;
  }

  // @intent Undo host git autocrlf so patch-installed shell scripts stay LF on Windows.
  private async finalizePatchedFile(fullPath: string, targetPath: string): Promise<void> {
    if (await ensureFileUsesLfIfNeeded(fullPath)) {
      Logger.debug(`Normalized line endings to LF for ${targetPath}`);
    }
  }

  // @intent Dual-write create must not rewrite a file that already has the module bytes
  private patchedContentMatches(existing: string, desired: string, targetPath: string): boolean {
    if (this.isStrictJsonTarget(targetPath)) {
      try {
        return isDeepStrictEqual(JSON.parse(existing), JSON.parse(desired));
      } catch {
        // Fall through to text compare when either side is not JSON yet
      }
    }
    return normalizeTextToLf(existing).replace(/\s+$/u, '') === normalizeTextToLf(desired).replace(/\s+$/u, '');
  }

  private isStrictJsonTarget(targetPath: string): boolean {
    return STRICT_JSON_BASENAMES.has(path.basename(targetPath.replace(/\\/g, '/')));
  }

  // @intent Additive/3way must not report success when they concatenate invalid JSON
  private async invalidStrictJsonError(fullPath: string, targetPath: string): Promise<string | null> {
    if (!this.isStrictJsonTarget(targetPath) || !(await fs.pathExists(fullPath))) {
      return null;
    }
    const text = await fs.readFile(fullPath, 'utf-8');
    try {
      JSON.parse(text);
      return null;
    } catch (error) {
      return `Install produced invalid JSON at ${targetPath}: ${(error as Error).message}`;
    }
  }

  private async finalizeSuccessfulApply(
    patchFile: PatchFile,
    targetPath: string,
    fullPath: string,
    method: NonNullable<PatchApplicationResult['method']>,
    snapshot: { existed: boolean; content: string | null },
  ): Promise<PatchApplicationResult> {
    await this.finalizePatchedFile(fullPath, targetPath);
    const jsonError = await this.invalidStrictJsonError(fullPath, targetPath);
    if (jsonError) {
      await this.revertThreeWayConflictWrite(fullPath, targetPath, snapshot);
      Logger.warn(`  ✗ ${targetPath}: ${jsonError}`);
      return {
        success: false,
        file_path: targetPath,
        patch_file: patchFile.patch_file,
        operation: patchFile.operation,
        applied: false,
        status: 'failed',
        method,
        error: jsonError,
      };
    }
    return {
      success: true,
      file_path: targetPath,
      patch_file: patchFile.patch_file,
      operation: patchFile.operation,
      applied: true,
      status: 'success',
      method,
    };
  }

  // @intent Apply add-only stale-context patches near surviving context lines.
  private async tryApplyAdditiveContextPatch(
    patchFile: PatchFile,
    patchContent: string,
    fullPath: string,
    targetPath: string,
  ): Promise<PatchApplicationResult | null> {
    if (
      patchFile.operation === 'delete'
      || patchFile.operation === 'create'
      || !targetPath.replace(/\\/g, '/').startsWith('components/')
      || !(await fs.pathExists(fullPath))
    ) {
      return null;
    }

    const hunks = this.parseAdditiveHunks(patchContent);
    if (hunks === null || hunks.length === 0) {
      return null;
    }

    let content = await fs.readFile(fullPath, 'utf-8');
    const useLf = shouldNormalizePatchTextToLf(targetPath);
    const newline = useLf ? '\n' : (content.includes('\r\n') ? '\r\n' : '\n');
    const lines = content.split(/\r?\n/);
    let changed = false;

    for (const hunk of hunks) {
      // @intent Skip only when the WHOLE addition block is already present contiguously;
      // per-line text matching wrongly drops generic repeated lines (e.g. `{`, `},`) that
      // recur across a struct-literal file once an earlier module's entry added them.
      if (this.containsContiguousBlock(lines, hunk.additions)) {
        continue;
      }

      const insertAt = this.findAdditiveInsertionIndex(lines, hunk);
      lines.splice(insertAt, 0, ...hunk.additions);
      changed = true;
    }

    if (!changed) {
      return {
        success: true,
        file_path: targetPath,
        patch_file: patchFile.patch_file,
        operation: patchFile.operation,
        applied: true,
        status: 'success',
        method: 'additive-context',
      };
    }

    content = lines.join(newline);
    await fs.writeFile(fullPath, content, 'utf-8');

    return {
      success: true,
      file_path: targetPath,
      patch_file: patchFile.patch_file,
      operation: patchFile.operation,
      applied: true,
      status: 'success',
      method: 'additive-context',
    };
  }

  // @intent Restore preimage then hand wiring files to AI when additive-context is unsafe
  private async escalateAdditiveWiringToAiMerge(params: {
    patchFile: PatchFile;
    patchContent: string;
    targetPath: string;
    fullPath: string;
    preimage: string;
    wroteChanges: boolean;
    reason: string;
    verifyMeta?: Partial<PatchApplicationResult>;
  }): Promise<PatchApplicationResult> {
    const { patchFile, patchContent, targetPath, fullPath, preimage, wroteChanges, reason, verifyMeta } = params;
    if (wroteChanges) {
      await fs.writeFile(fullPath, preimage, 'utf-8');
    }

    if (
      !this.aiConfig.inline &&
      !this.aiConfig.disableHostMerge &&
      isAiReady(this.projectRoot)
    ) {
      Logger.warn(`${reason}; escalating to AI merge`);
      const aiResult = await this.tryAiMerge({ patchFile, patchContent, targetPath, fullPath });
      if (aiResult) {
        return { ...aiResult, ...(verifyMeta ?? {}) };
      }
    }

    return {
      success: false,
      file_path: targetPath,
      patch_file: patchFile.patch_file,
      operation: patchFile.operation,
      applied: false,
      status: 'requires_ai',
      method: 'additive-context',
      error: reason,
      warnings: [reason],
      ...(verifyMeta ?? {}),
    };
  }

  // @intent Lint-verify additive apply; wiring files escalate to tier-3 on failure
  private async finalizeAdditiveContextWithVerify(
    result: PatchApplicationResult,
    patchFile: PatchFile,
    patchContent: string,
    fullPath: string,
    targetPath: string,
    preimage: string,
  ): Promise<PatchApplicationResult> {
    const wroteChanges = (await fs.readFile(fullPath, 'utf-8')) !== preimage;
    const componentName = this.resolveComponentName(targetPath);
    const verifyOutcome = await runAdditiveContextVerify({
      projectRoot: this.projectRoot,
      targetPath,
      fullPath,
      componentName,
      moduleManifestPath: this.aiConfig.moduleManifestPath,
      patchMergeVerifyTimeoutSecs: this.aiConfig.patchMergeVerifyTimeoutSecs,
    });

    // @intent Add-only wiring splices are how a second module lands after the first
    // changed the same host file; keep them when the host has no verify command.
    if (!verifyOutcome) {
      return result;
    }

    const verifyMeta = {
      patchMergeVerifyAttempts: verifyOutcome.verifyAttempts,
      patchMergeVerifySource: verifyOutcome.source,
      ...(verifyOutcome.verifyResult.timedOut ? { patchMergeVerifyTimedOut: true } : {}),
    };

    if (verifyOutcome.ok) {
      return { ...result, ...verifyMeta };
    }

    const verifyError = `verify-failed after additive-context: ${
      verifyOutcome.verifyResult.stderr ||
      verifyOutcome.verifyResult.stdout ||
      'verify failed'
    }`;
    const wiring = await isAdditiveWiringTarget(this.projectRoot, targetPath, patchFile);
    if (wiring && !this.aiConfig.inline) {
      return this.escalateAdditiveWiringToAiMerge({
        patchFile,
        patchContent,
        targetPath,
        fullPath,
        preimage,
        wroteChanges,
        reason: verifyError,
        verifyMeta,
      });
    }

    if (wroteChanges) {
      await fs.writeFile(fullPath, preimage, 'utf-8');
    }

    return {
      success: false,
      file_path: targetPath,
      patch_file: patchFile.patch_file,
      operation: patchFile.operation,
      applied: false,
      status: 'failed',
      method: 'additive-context',
      error: verifyError,
      ...verifyMeta,
    };
  }

  private parseAdditiveHunks(patchContent: string): Array<{
    before: string[];
    additions: string[];
    after: string[];
  }> | null {
    const hunks: Array<{ before: string[]; additions: string[]; after: string[] }> = [];
    let current: { before: string[]; additions: string[]; after: string[] } | null = null;
    let seenAddition = false;

    for (const line of patchContent.split(/\r?\n/)) {
      if (line.startsWith('diff --git ') || line.startsWith('index ') || line.startsWith('new file mode ')) {
        continue;
      }
      if (line.startsWith('--- ') || line.startsWith('+++ ')) {
        continue;
      }
      if (line.startsWith('@@ ')) {
        if (current) {
          hunks.push(current);
        }
        current = { before: [], additions: [], after: [] };
        seenAddition = false;
        continue;
      }
      if (!current) {
        continue;
      }
      if (line.startsWith('+')) {
        current.additions.push(line.slice(1));
        seenAddition = true;
        continue;
      }
      if (line.startsWith('-')) {
        // @intent A removed blank line is only a placeholder another module may already have filled, so it is not a conflict
        if (line.slice(1).trim() === '') {
          continue;
        }
        return null;
      }

      const contextLine = line.startsWith(' ') ? line.slice(1) : line;
      if (seenAddition) {
        current.after.push(contextLine);
      } else {
        current.before.push(contextLine);
      }
    }

    if (current) {
      hunks.push(current);
    }

    return hunks.filter((hunk) => hunk.additions.length > 0);
  }

  private findAdditiveInsertionIndex(
    lines: string[],
    hunk: { before: string[]; additions: string[]; after: string[] },
  ): number {
    const afterIndex = this.findFirstContextLine(lines, hunk.after);
    if (afterIndex !== -1) {
      return afterIndex;
    }

    const beforeIndex = this.findLastContextLine(lines, hunk.before);
    if (beforeIndex !== -1) {
      return beforeIndex + 1;
    }

    return Math.max(0, lines.length - 1);
  }

  // @intent True when `block` already appears in `lines` as a contiguous run, in order
  private containsContiguousBlock(lines: string[], block: string[]): boolean {
    if (block.length === 0) return true;
    for (let start = 0; start <= lines.length - block.length; start++) {
      let matched = true;
      for (let k = 0; k < block.length; k++) {
        if (lines[start + k] !== block[k]) {
          matched = false;
          break;
        }
      }
      if (matched) return true;
    }
    return false;
  }

  private findFirstContextLine(lines: string[], context: string[]): number {
    for (const contextLine of context) {
      if (!contextLine.trim()) continue;
      const index = lines.indexOf(contextLine);
      if (index !== -1) return index;
    }
    return -1;
  }

  private findLastContextLine(lines: string[], context: string[]): number {
    for (let i = context.length - 1; i >= 0; i--) {
      const contextLine = context[i];
      if (!contextLine.trim()) continue;
      const index = lines.indexOf(contextLine);
      if (index !== -1) return index;
    }
    return -1;
  }

  /**
   * Tier 1: Try clean git apply
   * @param patchContent - Patch content
   * @param targetPath - Target file path
   * @returns Git apply result
   */
  private async tryGitApply(
    patchContent: string,
    targetPath: string
  ): Promise<GitApplyResult> {
    try {
      // Write patch to temp file
      const patchFilePath = await this.writePatchToTempFile(patchContent);

      // First, check if patch can be applied
      const checkResult = await this.executeGitCommand(
        `git -c core.autocrlf=false apply --check "${patchFilePath}"`,
        this.projectRoot
      );

      if (!checkResult.success) {
        // @intent Classify git apply failure for additive-context / AI recovery
        const errorType = classifyGitApplyError(checkResult.stderr, patchContent);
        
        return {
          success: false,
          method: 'git-apply',
          hasConflicts: false,
          error: checkResult.stderr,
          errorType,
        };
      }

      // Apply the patch
      const applyResult = await this.executeGitCommand(
        `git -c core.autocrlf=false apply "${patchFilePath}"`,
        this.projectRoot
      );

      return {
        success: applyResult.success,
        method: 'git-apply',
        hasConflicts: false,
        stdout: applyResult.stdout,
        stderr: applyResult.stderr,
      };
    } catch (error) {
      return {
        success: false,
        method: 'git-apply',
        hasConflicts: false,
        error: (error as Error).message,
        errorType: 'unknown',
      };
    }
  }

  /**
   * Tier 2: Try git apply with 3-way merge
   * @param patchContent - Patch content
   * @param targetPath - Target file path
   * @returns Git apply result
   */
  private async tryGitApply3Way(
    patchContent: string,
    targetPath: string
  ): Promise<GitApplyResult> {
    try {
      // Write patch to temp file
      const patchFilePath = await this.writePatchToTempFile(patchContent);

      // Try 3-way merge
      const applyResult = await this.executeGitCommand(
        `git -c core.autocrlf=false apply --3way "${patchFilePath}"`,
        this.projectRoot
      );

      // @intent Classify error type if 3-way merge failed
      let errorType: 'corrupt' | 'path' | 'format' | 'context' | 'unknown' | undefined;
      if (!applyResult.success) {
        errorType = classifyGitApplyError(applyResult.stderr, patchContent);
      }

      return {
        success: applyResult.success,
        method: 'git-apply-3way',
        hasConflicts: !applyResult.success,
        stdout: applyResult.stdout,
        stderr: applyResult.stderr,
        errorType,
      };
    } catch (error) {
      return {
        success: false,
        method: 'git-apply-3way',
        hasConflicts: true,
        error: (error as Error).message,
        errorType: 'unknown',
      };
    }
  }

  /**
   * Check if a file contains git conflict markers
   * @param filePath - Path to file to check
   * @returns True if conflict markers found
   */
  private async checkForConflicts(filePath: string): Promise<boolean> {
    try {
      const content = await fs.readFile(filePath, 'utf-8');
      return this.hasGitConflictMarkers(content);
    } catch (error) {
      Logger.warn(`Could not check for conflicts in ${filePath}: ${(error as Error).message}`);
      return false;
    }
  }

  // @intent Require <<<<<<< so markdown ======= headings are not treated as conflicts
  private hasGitConflictMarkers(content: string): boolean {
    return content.includes('<<<<<<<') && (content.includes('=======') || content.includes('>>>>>>>'));
  }

  // @intent Capture working-tree bytes before git apply --3way may rewrite them
  private async snapshotWorkingTreeFile(
    fullPath: string,
  ): Promise<{ existed: boolean; content: string | null }> {
    if (await fs.pathExists(fullPath)) {
      return { existed: true, content: await fs.readFile(fullPath, 'utf-8') };
    }
    return { existed: false, content: null };
  }

  // @intent Restore the pre-3way file and clear any index state git apply --3way left
  private async revertThreeWayConflictWrite(
    fullPath: string,
    targetPath: string,
    snapshot: { existed: boolean; content: string | null },
  ): Promise<void> {
    const gitPath = targetPath.replace(/\\/g, '/');
    await this.executeGitCommand(
      `git -c core.autocrlf=false reset HEAD -- "${gitPath}"`,
      this.projectRoot,
    );
    if (snapshot.existed) {
      await fs.ensureDir(path.dirname(fullPath));
      await fs.writeFile(fullPath, snapshot.content ?? '', 'utf-8');
    } else if (await fs.pathExists(fullPath)) {
      await fs.remove(fullPath);
      await this.executeGitCommand(
        `git -c core.autocrlf=false rm -f --cached -- "${gitPath}"`,
        this.projectRoot,
      );
    }
    Logger.debug(`Reverted 3-way conflict markers for ${targetPath}; escalating to AI merge`);
  }

  // @intent After reverting markers, hand the original patch to inline or live AI merge
  private async escalateRevertedThreeWayToAiMerge(params: {
    patchFile: PatchFile;
    patchContent: string;
    targetPath: string;
    fullPath: string;
  }): Promise<PatchApplicationResult> {
    const { patchFile, patchContent, targetPath, fullPath } = params;
    const warning = 'Reverted 3-way conflict markers; patch requires AI merge';

    if (this.isLockFilePatch(patchFile) || patchFile.operation === 'delete') {
      return {
        success: false,
        file_path: targetPath,
        patch_file: patchFile.patch_file,
        operation: patchFile.operation,
        applied: false,
        status: 'requires_ai',
        method: 'manual',
        error: warning,
        warnings: [warning],
      };
    }

    if (this.aiConfig.inline && (await this.shouldEmitInlineMerge(patchFile, 'context', fullPath))) {
      const inlineResult = await this.emitInlineMerge({
        patchFile,
        patchContent,
        targetPath,
        fullPath,
      });
      if (inlineResult) {
        return {
          ...inlineResult,
          warnings: [...(inlineResult.warnings ?? []), warning],
        };
      }
    }

    if (this.shouldAttemptAiMerge(patchFile, 'context')) {
      const aiResult = await this.tryAiMerge({
        patchFile,
        patchContent,
        targetPath,
        fullPath,
      });
      if (aiResult) {
        return aiResult;
      }
    }

    return {
      success: false,
      file_path: targetPath,
      patch_file: patchFile.patch_file,
      operation: patchFile.operation,
      applied: false,
      status: 'requires_ai',
      method: 'manual',
      error: warning,
      warnings: [warning],
    };
  }

  /**
   * Execute a git command
   * @param command - Git command to execute
   * @param cwd - Working directory
   * @returns Command result
   */
  private async executeGitCommand(
    command: string,
    cwd: string
  ): Promise<{ success: boolean; stdout: string; stderr: string }> {
    try {
      const { stdout, stderr } = await execAsync(command, { cwd });
      return { success: true, stdout, stderr };
    } catch (error: any) {
      return {
        success: false,
        stdout: error.stdout || '',
        stderr: error.stderr || error.message,
      };
    }
  }

  /**
   * Write patch content to a temp file
   * @param patchContent - Patch content
   * @returns Path to temp file
   */
  // @intent Unique patch temp files so parallel applies cannot clobber each other
  private async writePatchToTempFile(patchContent: string): Promise<string> {
    const tempFilePath = path.join(this.tempDir, `patch-${randomUUID()}.diff`);
    await fs.ensureDir(this.tempDir);
    await fs.writeFile(tempFilePath, patchContent, 'utf-8');
    return tempFilePath;
  }

  /**
   * Truncates long intent strings for display
   * @param intent - Intent string
   * @returns Truncated string
   */
  private truncateIntent(intent: string): string {
    const maxLength = 120;
    if (intent.length <= maxLength) {
      return intent;
    }
    return intent.substring(0, maxLength) + '...';
  }

  /**
   * Format patch content for display (deprecated, now applying directly)
   * @param patchContent - Patch content
   * @returns Formatted string
   */
  private formatPatchForDisplay(patchContent: string): string {
    const lines = patchContent.split('\n');
    const maxLines = 20;
    
    if (lines.length <= maxLines) {
      return patchContent;
    }
    
    const truncated = lines.slice(0, maxLines).join('\n');
    return truncated + `\n... (${lines.length - maxLines} more lines)`;
  }

  // @intent Gate inline deferral: same eligibility as live merge but needs the file present
  private async shouldEmitInlineMerge(
    patchFile: PatchFile,
    errorType: string,
    fullPath: string,
  ): Promise<boolean> {
    if (this.isLockFilePatch(patchFile)) {
      return false;
    }
    if (patchFile.operation === 'delete') {
      return false;
    }
    if (errorType !== 'context' && errorType !== 'unknown') {
      return false;
    }
    // @intent Inline merge needs the current file content as the preimage
    return fs.pathExists(fullPath);
  }

  // @intent Write an inline merge prompt + TASKS row; return a deferred requires_ai result
  private async emitInlineMerge(params: {
    patchFile: PatchFile;
    patchContent: string;
    targetPath: string;
    fullPath: string;
  }): Promise<PatchApplicationResult | null> {
    try {
      const currentFileContent = await fs.readFile(params.fullPath, 'utf-8');
      const componentName = this.resolveComponentName(params.targetPath);
      const packageName = this.aiConfig.packageName || 'thonnas-package';
      this.inlineMergeIndex += 1;
      const { tasksPath } = await writeInlineMergePromptArtifact({
        projectRoot: this.projectRoot,
        targetPath: params.targetPath,
        currentFileContent,
        patchContent: params.patchContent,
        packageName,
        componentName,
        promptIndex: this.inlineMergeIndex,
      });
      this.inlineMergeCount += 1;
      this.inlineMergeTasksPathValue = tasksPath;
      Logger.warn(
        `  ⚠ ${params.targetPath}: deferred to inline AI (see ${INLINE_INSTALL_MERGE_BUNDLE_REL_POSIX}/TASKS.md)`,
      );
      return {
        success: false,
        file_path: params.targetPath,
        patch_file: params.patchFile.patch_file,
        operation: params.patchFile.operation,
        applied: false,
        status: 'requires_ai',
        method: 'manual',
        error: `${INLINE_MERGE_DEFERRED_ERROR_PREFIX}: ${INLINE_INSTALL_MERGE_BUNDLE_REL_POSIX}/TASKS.md`,
        warnings: [`Inline AI merge task emitted under ${INLINE_INSTALL_MERGE_BUNDLE_REL_POSIX}/`],
      };
    } catch (error) {
      Logger.warn(`  Failed to emit inline merge prompt for ${params.targetPath}: ${(error as Error).message}`);
      return null;
    }
  }

  private shouldAttemptAiMerge(patchFile: PatchFile, errorType: string): boolean {
    // @intent Inline mode defers to host AI prompts; never run a live merge
    if (this.aiConfig.inline) {
      return false;
    }
    // @intent Host AI merge tier engages only for AI-ready projects (unless disabled)
    if (this.aiConfig.disableHostMerge || !isAiReady(this.projectRoot)) {
      return false;
    }
    if (this.isLockFilePatch(patchFile)) {
      return false;
    }
    if (patchFile.operation === 'delete') {
      return false;
    }
    return errorType === 'context' || errorType === 'unknown';
  }

  // @intent Keep package-manager lockfiles out of AI merge paths by default.
  private isLockFilePatch(patchFile: PatchFile): boolean {
    return patchFile.lock_file === true || patchFile.special === 'lock-file';
  }

  private async ensureAiAvailable(): Promise<boolean> {
    const merger = await this.getAiMerger();
    if (!merger) return false;
    if (this.aiAvailabilityChecked) {
      return this.aiAvailable;
    }
    this.aiAvailabilityChecked = true;
    try {
      this.aiAvailable = await merger.isAvailable();
    } catch (error) {
      Logger.warn(`AI provider check failed: ${(error as Error).message}`);
      this.aiAvailable = false;
    }
    if (!this.aiAvailable) {
      Logger.warn('AI provider unavailable, falling back to manual resolution.');
    }
    return this.aiAvailable;
  }

  private resolveComponentName(targetPath: string): string {
    const normalized = targetPath.replace(/\\/g, '/');
    if (normalized.startsWith('components/')) {
      const parts = normalized.split('/');
      if (parts.length > 1) {
        return parts[1];
      }
    }
    return this.aiConfig.componentName || 'project-root';
  }

  private async tryAiMerge(params: {
    patchFile: PatchFile;
    patchContent: string;
    targetPath: string;
    fullPath: string;
  }): Promise<PatchApplicationResult | null> {
    if (!(await this.ensureAiAvailable())) {
      return null;
    }
    const merger = await this.getAiMerger();
    if (!merger) {
      return null;
    }

    const fileExists = await fs.pathExists(params.fullPath);
    if (!fileExists) {
      return null;
    }

    const moduleName = this.aiConfig.packageName || 'thonnas-package';
    const componentName = this.resolveComponentName(params.targetPath);
    const customizations = await this.extractCustomizations(params.fullPath);
    const { sandboxRoot, writer } = await this.createSandboxWriter();

    Logger.info(`🤖 Tier 3: Attempting AI merge for ${params.targetPath} (${moduleName} → ${componentName})`);

    try {
      const aiResult: PatchMergeResult = await merger.mergePatch({
        filePath: params.targetPath,
        patchContent: params.patchContent,
        moduleName,
        componentName,
        customizations,
        patchMergeVerifyMaxRetries: this.aiConfig.patchMergeVerifyMaxRetries,
        moduleManifestPath: this.aiConfig.moduleManifestPath,
        patchMergeVerifyTimeoutSecs: this.aiConfig.patchMergeVerifyTimeoutSecs,
        skipAiValidation: this.aiConfig.skipAiValidation,
      });

      if (!aiResult.success || !aiResult.mergedContent) {
        const errMsg = aiResult.error?.trim() ? aiResult.error : 'AI merge failed';
        const artifactHint = aiResult.debugArtifactPath
          ? ` (artifact: ${aiResult.debugArtifactPath})`
          : '';
        Logger.error(`🤖 AI merge failed for ${params.targetPath}: ${errMsg}${artifactHint}`);
        return {
          success: false,
          file_path: params.targetPath,
          patch_file: params.patchFile.patch_file,
          operation: params.patchFile.operation,
          applied: false,
          status: 'ai_merge_failed',
          method: 'ai-merge',
          error: errMsg,
        };
      }

      await writer.writeFile(params.targetPath, aiResult.mergedContent);
      await this.promoteSandboxFile(writer, params.targetPath, params.fullPath);

      if (aiResult.validated) {
        Logger.info(
          `🛡 Tier 4: Validation ${aiResult.validationIssues && aiResult.validationIssues.length > 0 ? 'completed with warnings' : 'passed'
          } (${Math.round((aiResult.tier4Confidence || aiResult.confidence) * 100)}% confidence)`
        );
      }

      Logger.info(`🤖 Tier 3: AI merge succeeded (${Math.round(aiResult.confidence * 100)}% confidence)`);

      const result: PatchApplicationResult = {
        success: true,
        file_path: params.targetPath,
        patch_file: params.patchFile.patch_file,
        operation: params.patchFile.operation,
        applied: true,
        status: 'success',
        method: 'ai-merge',
        aiProvider: aiResult.aiProvider,
        aiConfidence: aiResult.confidence,
        aiValidated: aiResult.validated,
        validationIssues: aiResult.validationIssues,
        patchMergeVerifyAttempts: aiResult.verifyAttempts,
        patchMergeVerifySource: aiResult.patchMergeVerifySource,
        patchMergeVerifyTimedOut: aiResult.patchMergeVerifyTimedOut,
        warnings: aiResult.validationIssues && aiResult.validationIssues.length > 0 ? aiResult.validationIssues : undefined,
      };
      return result;
    } catch (error) {
      const errMsg = (error as Error).message?.trim()
        ? (error as Error).message
        : 'AI merge failed';
      Logger.error(`🤖 AI merge failed for ${params.targetPath}: ${errMsg}`);
      return {
        success: false,
        file_path: params.targetPath,
        patch_file: params.patchFile.patch_file,
        operation: params.patchFile.operation,
        applied: false,
        status: 'ai_merge_failed',
        method: 'ai-merge',
        error: errMsg,
      };
    } finally {
      await this.cleanupSandbox(writer.getWorkingDirectory());
    }
  }

  private async createSandboxWriter(): Promise<{ sandboxRoot: string; writer: SafeSandboxedWriter }> {
    const sandboxRoot = path.join(this.sandboxBaseDir, `${Date.now()}-${randomUUID()}`);
    await fs.ensureDir(sandboxRoot);
    return { sandboxRoot, writer: new SafeSandboxedWriter(sandboxRoot) };
  }

  private async promoteSandboxFile(writer: SafeSandboxedWriter, relativePath: string, destination: string): Promise<void> {
    const sandboxFilePath = writer.resolvePath(relativePath);
    const exists = await fs.pathExists(sandboxFilePath);
    if (!exists) {
      throw new Error(`Sandbox promotion failed: ${relativePath} was not written`);
    }
    await fs.ensureDir(path.dirname(destination));
    await fs.copy(sandboxFilePath, destination, { overwrite: true, errorOnExist: false });
    await ensureFileUsesLfIfNeeded(destination);
  }

  private async cleanupSandbox(sandboxRoot: string): Promise<void> {
    try {
      if (sandboxRoot && await fs.pathExists(sandboxRoot)) {
        await fs.remove(sandboxRoot);
      }
    } catch (error) {
      Logger.warn(`Failed to cleanup sandbox at ${sandboxRoot}: ${(error as Error).message}`);
    }
  }

  private async extractCustomizations(fullPath: string): Promise<string[]> {
    try {
      const content = await fs.readFile(fullPath, 'utf-8');
      const lines = content.split(/\r?\n/);
      const keywords = ['CUSTOM', 'HAND-EDIT', 'MANUAL', 'DO NOT EDIT'];
      const matches: string[] = [];
      lines.forEach((line) => {
        const upper = line.toUpperCase();
        if (keywords.some((k) => upper.includes(k))) {
          matches.push(line.trim());
        }
      });
      return matches.slice(0, 5);
    } catch {
      return [];
    }
  }
}

