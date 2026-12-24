/**

 * Host AI Provider — init-hook runner

 *

 * Runs a provider lib's `init_hook` during `thonnas init` (model pulls, daemon

 * detection, API-key / tool verification). Node hooks load in-process via the

 * CLI's embedded Node (same pattern as `runtime-loader`). Shell hooks still

 * spawn as subprocesses.

 *

 * Hooks receive `AiInitHookContext` via `THONNAS_AI_INIT_CONTEXT` and must

 * default-export an async function. A `node dist/init.js` entry remains for

 * manual debugging.

 */



import * as path from 'path';

import * as fs from 'fs-extra';

import { spawn as nodeSpawn } from 'child_process';

import type { ChildProcess, SpawnOptions } from 'child_process';

import type { AiInitHookContext } from './contract';

import type { AiProviderManifest } from './manifest-types';

import { loadCjsWithThonnasResolve, withThonnasLibsResolveHook } from './thonnas-lib-resolve';



/** Thrown when a provider init hook exits non-zero or cannot be run. */

export class AiInitHookError extends Error {

  constructor(message: string) {

    super(message);

    this.name = 'AiInitHookError';

  }

}



export type SpawnFn = (command: string, args: string[], options: SpawnOptions) => ChildProcess;



export type RequireHookFn = (hookFile: string, contextJson: string) => Promise<void>;



export interface RunInitHookDeps {

  spawn?: SpawnFn;

  requireHook?: RequireHookFn;

}



export interface RunInitHookResult {

  ran: boolean;

}



function isJavascriptHook(hookFile: string): boolean {

  const ext = path.extname(hookFile).toLowerCase();

  return ext === '.js' || ext === '.cjs' || ext === '.mjs';

}



type HookLabel = 'init_hook' | 'verify_hook';



// @intent Resolve the hook's default export (or runInitHook) for in-process execution

function resolveInProcessRunner(mod: unknown): (() => Promise<void>) | undefined {

  if (typeof mod === 'function') {

    return mod as () => Promise<void>;

  }

  if (!mod || typeof mod !== 'object') return undefined;

  const record = mod as Record<string, unknown>;

  const candidate = record.default ?? record.runInitHook ?? record.runVerifyHook;

  return typeof candidate === 'function' ? (candidate as () => Promise<void>) : undefined;

}



// @intent Load a JS init hook in-process using the CLI embedded Node runtime

async function runJavascriptInitHookInProcess(

  libRoot: string,

  hookFile: string,

  contextJson: string,

  requireHook?: RequireHookFn,

  label: HookLabel = 'init_hook',

): Promise<void> {

  if (requireHook) {

    await requireHook(hookFile, contextJson);

    return;

  }



  const manifestPath = path.join(libRoot, 'thonnas-package.json');

  const resolvedHook = path.resolve(hookFile);

  const priorContext = process.env.THONNAS_AI_INIT_CONTEXT;



  try {

    process.env.THONNAS_AI_INIT_CONTEXT = contextJson;

    const libsDir = path.dirname(libRoot);

    await withThonnasLibsResolveHook(libsDir, async () => {

      let mod: unknown;

      try {

        mod = loadCjsWithThonnasResolve(resolvedHook);

      } catch (error) {

        throw new AiInitHookError(

          `Failed to load ${label} ${resolvedHook}: ${(error as Error).message}`,

        );

      }



      const runner = resolveInProcessRunner(mod);

      if (!runner) {

        throw new AiInitHookError(

          `${label} ${resolvedHook} must default-export an async function (or export runInitHook).`,

        );

      }



      await runner();

    });

  } catch (error) {

    if (error instanceof AiInitHookError) throw error;

    throw new AiInitHookError(`Provider ${label} failed: ${(error as Error).message}`);

  } finally {

    if (priorContext === undefined) {

      delete process.env.THONNAS_AI_INIT_CONTEXT;

    } else {

      process.env.THONNAS_AI_INIT_CONTEXT = priorContext;

    }

  }

}



// @intent Spawn shell init hooks; pass context via stdin + env

async function runShellInitHookSubprocess(

  hookFile: string,

  ctx: AiInitHookContext,

  contextJson: string,

  spawn: SpawnFn,

  label: HookLabel = 'init_hook',

): Promise<RunInitHookResult> {

  const child = spawn('bash', [hookFile], {

    cwd: ctx.projectRoot,

    env: { ...process.env, THONNAS_AI_INIT_CONTEXT: contextJson },

    stdio: ctx.quiet ? ['pipe', 'ignore', 'pipe'] : ['pipe', 'inherit', 'pipe'],

  });



  return await new Promise<RunInitHookResult>((resolve, reject) => {

    let stderr = '';

    if (child.stderr) {

      child.stderr.on('data', (chunk: Buffer) => {

        stderr += chunk.toString();

      });

    }

    child.on('error', (err: Error) => {

      reject(new AiInitHookError(`Failed to spawn ${label} ${hookFile}: ${err.message}`));

    });

    child.on('close', (code: number | null) => {

      if (code === 0) {

        resolve({ ran: true });

      } else {

        reject(

          new AiInitHookError(

            `Provider ${label} exited with code ${code ?? 'null'}${stderr ? `:\n${stderr.trim()}` : '.'}`,

          ),

        );

      }

    });



    if (child.stdin) {

      child.stdin.end(contextJson);

    }

  });

}



// @intent Run the lib init_hook in-process (JS) or via subprocess (.sh)

export async function runInitHook(

  libRoot: string,

  manifest: AiProviderManifest,

  ctx: AiInitHookContext,

  deps: RunInitHookDeps = {},

): Promise<RunInitHookResult> {

  return runManifestHook(libRoot, manifest.init_hook, 'init_hook', ctx, deps);

}



// @intent Run the lib verify_hook: proves the provider can answer with the current credentials.

// A provider that declares none is not verified ({ ran: false }); that is the no-op case.

export async function runVerifyHook(

  libRoot: string,

  manifest: AiProviderManifest,

  ctx: AiInitHookContext,

  deps: RunInitHookDeps = {},

): Promise<RunInitHookResult> {

  return runManifestHook(libRoot, manifest.verify_hook, 'verify_hook', ctx, deps);

}



// @intent Shared runner for manifest-declared hooks (same context contract for both)

async function runManifestHook(

  libRoot: string,

  hookEntry: string | undefined,

  label: HookLabel,

  ctx: AiInitHookContext,

  deps: RunInitHookDeps,

): Promise<RunInitHookResult> {

  if (!hookEntry) {

    return { ran: false };

  }



  const hookFile = path.resolve(libRoot, hookEntry);

  if (!(await fs.pathExists(hookFile))) {

    throw new AiInitHookError(

      `${label} "${hookEntry}" not found for provider lib at ${libRoot} (resolved ${hookFile}).`,

    );

  }



  const contextJson = JSON.stringify(ctx);



  if (isJavascriptHook(hookFile)) {

    await runJavascriptInitHookInProcess(libRoot, hookFile, contextJson, deps.requireHook, label);

    return { ran: true };

  }



  const spawn = deps.spawn ?? nodeSpawn;

  return runShellInitHookSubprocess(hookFile, ctx, contextJson, spawn, label);

}



