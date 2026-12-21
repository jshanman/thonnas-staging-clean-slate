/**
 * Post-additive-context verify — lint on written file; wiring escalation hook.
 */

import * as path from 'path';
import * as fs from 'fs-extra';
import { PackageParser } from './package-parser';
import type { PatchFile } from './types/patch';
import {
  resolvePatchMergeVerifyCommand,
  runPatchMergeVerify,
  resolvePatchMergeVerifyTimeoutSecs,
  type PatchMergeVerifySource,
  type PatchMergeVerifyResult,
} from './patch-merge-verify';
import {
  isWiringPath,
  normalizeComponentRelativePath,
  resolveEffectiveWiringPaths,
  type ThonnasComponentMetadata,
} from './resolve-effective-wiring-paths';
import type { UserPreferences } from './types';

export interface AdditiveContextVerifyOutcome {
  ok: boolean;
  verifyAttempts: number;
  source: PatchMergeVerifySource;
  verifyResult: PatchMergeVerifyResult;
}

// @intent Detect module-wiring patches or paths in the component wiring set
export async function isAdditiveWiringTarget(
  projectRoot: string,
  targetPath: string,
  patchFile: PatchFile,
): Promise<boolean> {
  if (patchFile.special === 'module-wiring') {
    return true;
  }

  const normalized = targetPath.replace(/\\/g, '/');
  if (!normalized.startsWith('components/')) {
    return false;
  }

  const segments = normalized.split('/');
  if (segments.length < 3) {
    return false;
  }

  const componentKey = segments[1];
  const componentRelative = normalizeComponentRelativePath(segments.slice(2).join('/'));
  const componentRoot = path.join(projectRoot, 'components', componentKey);
  const manifestPath = path.join(componentRoot, 'thonnas-package.json');
  if (!(await fs.pathExists(manifestPath))) {
    return false;
  }

  const pkg = await PackageParser.parseThonnasPackage(manifestPath, { strict: false });
  const thonnas = pkg.thonnas as ThonnasComponentMetadata | undefined;
  if (!thonnas) {
    return false;
  }

  const resolution = await resolveEffectiveWiringPaths(componentRoot, {
    module_path: thonnas.module_path,
    wiring_file: thonnas.wiring_file,
    wiring_globs: thonnas.wiring_globs,
  });
  return isWiringPath(resolution, componentRelative);
}

// @intent Run lint verify on the on-disk file after additive-context apply
export async function runAdditiveContextVerify(options: {
  projectRoot: string;
  targetPath: string;
  fullPath: string;
  componentName: string;
  moduleManifestPath?: string;
  patchMergeVerifyTimeoutSecs?: number;
  prefs?: UserPreferences;
  runVerify?: typeof runPatchMergeVerify;
  resolveVerify?: typeof resolvePatchMergeVerifyCommand;
}): Promise<AdditiveContextVerifyOutcome | undefined> {
  const resolveVerify = options.resolveVerify ?? resolvePatchMergeVerifyCommand;
  const resolved = await resolveVerify(options.projectRoot, {
    componentName: options.componentName,
    moduleManifestPath: options.moduleManifestPath,
  });
  if (!resolved) {
    return undefined;
  }

  const timeoutSecs = resolvePatchMergeVerifyTimeoutSecs({
    flag: options.patchMergeVerifyTimeoutSecs,
    env: process.env,
    prefs: options.prefs,
  });

  const runVerify = options.runVerify ?? runPatchMergeVerify;
  const verifyResult = await runVerify(resolved.command, [options.fullPath], options.projectRoot, {
    timeoutSecs,
  });

  return {
    ok: verifyResult.ok,
    verifyAttempts: 1,
    source: resolved.source,
    verifyResult,
  };
}

