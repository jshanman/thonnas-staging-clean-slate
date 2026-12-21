/**
 * Host AI Provider — runtime loader
 *
 * Dynamic-imports a provider lib's `runtime_entry` module from an explicit lib
 * root and returns a contract-conforming `AiProviderRuntime`. The CLI calls this
 * after a lib is installed (init / ai prompt / patch merge) without any
 * provider-specific knowledge.
 *
 * Takes an explicit `libRoot` (never `process.cwd()`) so callers control scope and
 * the loader stays trivially testable (Phase 2 learning L-7). Mirrors the dynamic
 * `createRequire` load pattern of `ai-providers/installed-ai-provider-loader.ts`.
 */

import * as path from 'path';
import * as fs from 'fs-extra';
import { PackageParser } from '../package-parser';
import type {
  AiCallDebugHooks,
  AiProviderRuntime,
  AiProviderRuntimeFactory,
} from './contract';
import { assertConformsToRuntime } from './runtime-conformance';
import { loadCjsWithThonnasResolve, withThonnasLibsResolveHook } from './thonnas-lib-resolve';

/** Thrown when a provider lib cannot be loaded into a runtime. */
export class AiProviderLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiProviderLoadError';
  }
}

// @intent Resolve a lib root under the project for an installed lib key
export function resolveInstalledLibRoot(projectRoot: string, key: string): string {
  return path.join(projectRoot, '.thonnas', 'libs', key);
}

/**
 * Load and instantiate the `AiProviderRuntime` exposed by the lib at `libRoot`.
 * @throws AiProviderLoadError for missing manifest, missing `ai_provider` block,
 *   unresolvable `runtime_entry`, or a non-function/non-conforming factory.
 */
// @intent Dynamic-load runtime_entry, invoke its factory, and validate conformance
export async function loadAiProviderRuntime(
  libRoot: string,
  opts: { model?: string; debugHooks?: AiCallDebugHooks } = {},
): Promise<AiProviderRuntime> {
  const manifestPath = path.join(libRoot, 'thonnas-package.json');

  let pkg;
  try {
    pkg = await PackageParser.parseThonnasPackage(manifestPath, { strict: false });
  } catch (error) {
    throw new AiProviderLoadError(
      `Failed to read provider lib manifest at ${manifestPath}: ${(error as Error).message}`,
    );
  }

  const aiProvider = pkg.thonnas?.ai_provider;
  if (!aiProvider) {
    throw new AiProviderLoadError(
      `Lib at ${libRoot} has no thonnas.ai_provider block; it is not an ai-provider lib.`,
    );
  }

  const entryFile = path.resolve(libRoot, aiProvider.runtime_entry);
  if (!(await fs.pathExists(entryFile))) {
    throw new AiProviderLoadError(
      `runtime_entry "${aiProvider.runtime_entry}" not found for provider lib at ${libRoot} (resolved ${entryFile}).`,
    );
  }

  // Sibling libs live under .thonnas/libs/{key}; never nested node_modules.
  const libsDir = path.dirname(libRoot);

  try {
    return await withThonnasLibsResolveHook(libsDir, async () => {
      let mod: Record<string, unknown>;
      try {
        mod = loadCjsWithThonnasResolve(entryFile);
      } catch (error) {
        const msg = (error as Error).message;
        const hint = msg.includes('@thonnas/')
          ? ` Ensure @thonnas/* lib deps are installed as siblings under ${libsDir} (not node_modules).`
          : '';
        throw new AiProviderLoadError(
          `Failed to load runtime_entry ${entryFile}: ${msg}.${hint}`,
        );
      }

      const candidate = (
        mod && typeof mod === 'object' && 'default' in mod ? mod.default : mod
      ) as unknown;
      if (typeof candidate !== 'function') {
        throw new AiProviderLoadError(
          `runtime_entry ${entryFile} must default-export an AiProviderRuntimeFactory function.`,
        );
      }

      const factory = candidate as AiProviderRuntimeFactory;
      const runtime = await factory({ model: opts.model, debugHooks: opts.debugHooks });
      assertConformsToRuntime(runtime, `provider lib runtime at ${libRoot}`);
      return runtime;
    });
  } catch (error) {
    if (error instanceof AiProviderLoadError) throw error;
    throw new AiProviderLoadError(
      `Failed to load runtime_entry ${entryFile}: ${(error as Error).message}`,
    );
  }
}

