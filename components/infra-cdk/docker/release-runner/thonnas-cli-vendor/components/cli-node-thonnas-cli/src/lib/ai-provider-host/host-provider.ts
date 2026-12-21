/**
 * Host AI Provider — shared provider resolution
 *
 * Resolution order (P12): CLI override → `ai.operations.<id>.provider_lib` →
 * `default_ai_provider_lib` → ai-ready sentinel.
 */

import * as path from 'path';
import * as fs from 'fs-extra';
import { PackageParser } from '../package-parser';
import { resolveInstalledLibRoot } from './runtime-loader';
import {
  loadAndValidateProviderCapability,
  type AiProviderCapability,
} from './capability-schema';
import { readAiReady } from './ai-ready';
import type { AiProviderManifest } from './manifest-types';
import {
  type AiOperationId,
  loadProjectPreferences,
  resolveOperationAiPrefs,
} from './operation-prefs';

export const EMPTY_AI_CAPABILITY: AiProviderCapability = {
  providers: { models: {}, strategies: {} },
};

export interface ResolvedHostProvider {
  providerKey: string;
  libRoot: string;
  manifest: AiProviderManifest;
  capability: AiProviderCapability;
}

export interface ResolveHostProviderOptions {
  operation?: AiOperationId;
  providerOverride?: string;
}

export interface ResolveHostProviderSeams extends ResolveHostProviderOptions {
  resolveProvider?: (
    projectRoot: string,
    options?: ResolveHostProviderOptions,
  ) => Promise<string | undefined>;
  resolveLibRoot?: (projectRoot: string, key: string) => string;
  loadCapability?: (capabilityPath: string) => Promise<AiProviderCapability>;
  pathExists?: (p: string) => Promise<boolean>;
}

// @intent Resolve provider key: flag → operation prefs → default prefs → sentinel
export async function resolveProviderKey(
  projectRoot: string,
  options: ResolveHostProviderOptions = {},
): Promise<string | undefined> {
  if (options.providerOverride) {
    return options.providerOverride;
  }

  const prefs = await loadProjectPreferences(projectRoot);

  const opPrefs = resolveOperationAiPrefs(prefs, options.operation);
  if (opPrefs?.provider_lib) {
    return opPrefs.provider_lib;
  }
  if (prefs.default_ai_provider_lib) {
    return prefs.default_ai_provider_lib;
  }

  const ready = readAiReady(projectRoot);
  return ready?.provider;
}

export async function defaultResolveProvider(
  projectRoot: string,
  options?: ResolveHostProviderOptions,
): Promise<string | undefined> {
  return resolveProviderKey(projectRoot, options);
}

// @intent Resolve provider key → lib root → manifest (+ optional capability)
export async function resolveHostProvider(
  projectRoot: string,
  seams: ResolveHostProviderSeams = {},
): Promise<ResolvedHostProvider | undefined> {
  const {
    operation,
    providerOverride,
    resolveProvider,
    resolveLibRoot,
    loadCapability,
    pathExists,
  } = seams;
  const resolveOpts: ResolveHostProviderOptions = { operation, providerOverride };
  const resolve = resolveProvider ?? defaultResolveProvider;
  const libRootFn = resolveLibRoot ?? resolveInstalledLibRoot;
  const exists = pathExists ?? ((p: string) => fs.pathExists(p));
  const loadCap = loadCapability ?? loadAndValidateProviderCapability;

  const providerKey = await resolve(projectRoot, resolveOpts);
  if (!providerKey) return undefined;

  const libRoot = libRootFn(projectRoot, providerKey);
  const manifestPath = path.join(libRoot, 'thonnas-package.json');
  if (!(await exists(manifestPath))) return undefined;

  const pkg = await PackageParser.parseThonnasPackage(manifestPath, { strict: false });
  const manifest = pkg.thonnas?.ai_provider as AiProviderManifest | undefined;
  if (!manifest) return undefined;

  let capability: AiProviderCapability = EMPTY_AI_CAPABILITY;
  const capabilityPath = path.join(libRoot, 'thonnas-ai.json');
  if (await exists(capabilityPath)) {
    capability = await loadCap(capabilityPath);
  }

  return { providerKey, libRoot, manifest, capability };
}

