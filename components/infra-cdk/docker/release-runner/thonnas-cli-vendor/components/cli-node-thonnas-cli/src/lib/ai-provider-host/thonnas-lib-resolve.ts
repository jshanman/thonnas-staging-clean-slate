/**
 * Resolve `@thonnas/*` requires to installed Thonnas libs under `.thonnas/libs/{key}`.
 *
 * Provider runtimes `require('@thonnas/ai-provider-core')`; those packages are Thonnas
 * libs (siblings under `.thonnas/libs/`), not npm modules. A scoped `module.registerHooks`
 * resolve hook maps the request for the duration of the load only.
 *
 * Note: Jest's runtime crashes (`Invalid array length`) when `registerHooks` is active,
 * so the hook is a no-op under Jest. Full load coverage is via a child-process smoke.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

/** Minimal typings for Node's synchronous module customization hooks (Node 22.15+/25+). */
interface ResolveHookContext {
  conditions: string[];
  importAttributes: Record<string, string>;
  parentURL?: string;
}

interface ResolveHookResult {
  url: string;
  shortCircuit?: boolean;
  format?: string | null;
}

type NextResolve = (
  specifier: string,
  context?: ResolveHookContext,
) => ResolveHookResult;

interface RegisterHooksHandle {
  deregister: () => void;
}

type RegisterHooks = (hooks: {
  resolve?: (
    specifier: string,
    context: ResolveHookContext,
    nextResolve: NextResolve,
  ) => ResolveHookResult;
}) => RegisterHooksHandle;

const nodeRequire = createRequire(__filename);

// @intent Access registerHooks even when @types/node predates the API
function getRegisterHooks(): RegisterHooks | undefined {
  const mod = nodeRequire('module') as { registerHooks?: RegisterHooks };
  return typeof mod.registerHooks === 'function' ? mod.registerHooks : undefined;
}

// @intent True when a directory looks like an installed Thonnas lib package
export function looksLikeInstalledLib(libRoot: string): boolean {
  return (
    fs.pathExistsSync(path.join(libRoot, 'package.json')) ||
    fs.pathExistsSync(path.join(libRoot, 'thonnas-package.json'))
  );
}

// @intent Map @thonnas/<name> to on-disk key guess (last path segment)
export function thonnasPackageNameToKeyGuess(packageName: string): string | undefined {
  if (!packageName.startsWith('@thonnas/')) return undefined;
  const rest = packageName.slice('@thonnas/'.length);
  if (!rest || rest.includes('/') || rest === '.' || rest === '..') return undefined;
  return rest;
}

// @intent Read package.json main (or fallback) for an installed lib root
function resolveLibMainEntry(libRoot: string): string | undefined {
  const pkgPath = path.join(libRoot, 'package.json');
  if (fs.pathExistsSync(pkgPath)) {
    try {
      const pkg = fs.readJsonSync(pkgPath) as { main?: string; name?: string };
      const main = typeof pkg.main === 'string' && pkg.main.trim() ? pkg.main : 'dist/index.js';
      const abs = path.resolve(libRoot, main);
      if (fs.pathExistsSync(abs)) return abs;
    } catch {
      // fall through
    }
  }
  const fallback = path.join(libRoot, 'dist', 'index.js');
  if (fs.pathExistsSync(fallback)) return fallback;
  const runtime = path.join(libRoot, 'dist', 'runtime.js');
  if (fs.pathExistsSync(runtime)) return runtime;
  return undefined;
}

// @intent Find lib root under libsDir whose package name matches @thonnas/...
function findLibRootForPackage(libsDir: string, packageName: string): string | undefined {
  const keyGuess = thonnasPackageNameToKeyGuess(packageName);
  const candidates: string[] = [];
  if (keyGuess) {
    candidates.push(path.join(libsDir, keyGuess));
  }
  if (fs.pathExistsSync(libsDir)) {
    for (const entry of fs.readdirSync(libsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const root = path.join(libsDir, entry.name);
      if (keyGuess && entry.name === keyGuess) continue;
      candidates.push(root);
    }
  }

  for (const libRoot of candidates) {
    if (!looksLikeInstalledLib(libRoot)) continue;
    for (const manifest of ['package.json', 'thonnas-package.json']) {
      const p = path.join(libRoot, manifest);
      if (!fs.pathExistsSync(p)) continue;
      try {
        const j = fs.readJsonSync(p) as { name?: string };
        if (j.name === packageName) return libRoot;
      } catch {
        // ignore
      }
    }
    if (keyGuess && path.basename(libRoot) === keyGuess) {
      return libRoot;
    }
  }
  return undefined;
}

/**
 * Resolve a `@thonnas/...` request to an absolute file under `libsDir`, or undefined.
 * Supports bare package names and subpath requires (`@thonnas/foo/dist/x`).
 */
// @intent Map @thonnas/* require request to a file under .thonnas/libs
export function resolveThonnasLibRequest(
  libsDir: string,
  request: string,
): string | undefined {
  if (!request.startsWith('@thonnas/')) return undefined;
  const slashAfterScope = request.indexOf('/', '@thonnas/'.length);
  const packageName =
    slashAfterScope === -1 ? request : request.slice(0, slashAfterScope);
  const subpath = slashAfterScope === -1 ? undefined : request.slice(slashAfterScope + 1);

  const libRoot = findLibRootForPackage(libsDir, packageName);
  if (!libRoot) return undefined;

  if (subpath) {
    const abs = path.resolve(libRoot, subpath);
    if (fs.pathExistsSync(abs)) return abs;
    if (fs.pathExistsSync(abs + '.js')) return abs + '.js';
    if (fs.pathExistsSync(abs + '.json')) return abs + '.json';
    return undefined;
  }

  return resolveLibMainEntry(libRoot);
}

/**
 * Run `fn` with a temporary `module.registerHooks` resolve that maps `@thonnas/*`
 * to sibling libs under `libsDir`. Always deregisters the hook afterward.
 *
 * Under Jest's own VM the hook is skipped (Jest + registerHooks raises
 * `Invalid array length`). CLI child processes spawned from Jest e2e inherit
 * `JEST_WORKER_ID` but still need the hook.
 */
// @intent True only inside Jest's module VM, not CLI bins spawned by e2e
function isJestModuleRuntime(): boolean {
  if (process.env.JEST_WORKER_ID === undefined) {
    return false;
  }
  const entry = (process.argv[1] ?? '').replace(/\\/g, '/');
  return !(
    entry.endsWith('/thonnas.js') ||
    entry.endsWith('/thonnas.ts') ||
    entry.endsWith('/bin/thonnas')
  );
}

// @intent Scope @thonnas/* resolve to .thonnas/libs for the duration of fn
export async function withThonnasLibsResolveHook<T>(
  libsDir: string,
  fn: () => T | Promise<T>,
): Promise<T> {
  if (isJestModuleRuntime()) {
    return await fn();
  }

  const registerHooks = getRegisterHooks();
  if (!registerHooks) {
    throw new Error(
      'module.registerHooks is required to resolve @thonnas/* libs from .thonnas/libs ' +
        '(Node.js 22.15+ / 25.5+). Upgrade the Node runtime used by the CLI.',
    );
  }

  const hooks = registerHooks({
    resolve(specifier: string, context: ResolveHookContext, nextResolve: NextResolve) {
      if (typeof specifier === 'string' && specifier.startsWith('@thonnas/')) {
        const mapped = resolveThonnasLibRequest(libsDir, specifier);
        if (mapped) {
          return {
            shortCircuit: true,
            url: pathToFileURL(mapped).href,
            format: 'commonjs',
          };
        }
      }
      return nextResolve(specifier, context);
    },
  });

  try {
    return await fn();
  } finally {
    hooks.deregister();
  }
}

/**
 * Load a CJS entry with createRequire while `@thonnas/*` registerHooks are active.
 */
// @intent Load provider CJS entry after scoped @thonnas/* resolve hooks are registered
export function loadCjsWithThonnasResolve(entryFile: string): Record<string, unknown> {
  const abs = path.resolve(entryFile);
  const req = createRequire(abs);
  if (req.cache[abs]) {
    delete req.cache[abs];
  }
  return req(abs) as Record<string, unknown>;
}

