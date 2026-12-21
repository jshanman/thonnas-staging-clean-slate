/**
 * Opt-in AI interaction debug trail for hangs diagnosis.
 *
 * Enabled by `--debug`, `THONNAS_DEBUG=1`, or `THONNAS_AI_DEBUG=1`. Writes under
 * `.thonnas/tmp/ai-debug/` and emits concise `[ai-debug]` Logger lines.
 * Failure artifacts under `ai-merge-failures/` remain unconditional and separate.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { Logger, LogLevel } from '../logger';

/** Duck-typed hooks matching ai-provider-core `AiCallDebugHooks`. */
export interface HostAiCallDebugHooks {
  onStart?: (info: {
    model: string;
    timeoutSecs?: number;
    projectRoot: string;
    meta?: { useCase?: string; filePath?: string; providerKey?: string };
  }) => void | Promise<void>;
  onRequest?: (info: {
    model: string;
    timeoutSecs?: number;
    projectRoot: string;
    system: string;
    user: string;
    meta?: { useCase?: string; filePath?: string; providerKey?: string };
  }) => void | Promise<void>;
  onEnd?: (info: {
    model: string;
    timeoutSecs?: number;
    projectRoot: string;
    latencyMs: number;
    response: string;
    meta?: { useCase?: string; filePath?: string; providerKey?: string };
  }) => void | Promise<void>;
  onError?: (info: {
    model: string;
    timeoutSecs?: number;
    projectRoot: string;
    latencyMs: number;
    error: string;
    rawResponse?: string;
    meta?: { useCase?: string; filePath?: string; providerKey?: string };
  }) => void | Promise<void>;
}

// @intent True when CLI --debug, Logger DEBUG, or THONNAS_DEBUG / THONNAS_AI_DEBUG is set
export function isAiDebugEnabled(
  opts?: { debug?: boolean },
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (opts?.debug) return true;
  if (Logger.getLevel() >= LogLevel.DEBUG) return true;
  const flag = (v: string | undefined) => {
    if (!v) return false;
    const n = v.trim().toLowerCase();
    return n === '1' || n === 'true' || n === 'yes';
  };
  return flag(env.THONNAS_DEBUG) || flag(env.THONNAS_AI_DEBUG);
}

// @intent Build a filesystem-safe stem from a relative path
function safePathStem(filePath: string | undefined): string {
  if (!filePath) return 'call';
  return (
    filePath
      .replace(/\\/g, '/')
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 100) || 'call'
  );
}

function stampNow(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function timeLabel(): string {
  return new Date().toISOString().slice(11, 23);
}

export interface CreateHostAiDebugHooksArgs {
  projectRoot: string;
  providerKey: string;
}

// @intent Build debug hooks that persist request/response under .thonnas/tmp/ai-debug/
export function createHostAiDebugHooks(args: CreateHostAiDebugHooksArgs): HostAiCallDebugHooks {
  let sessionDir: string | undefined;

  // @intent Ensure a per-call debug directory and return its path
  async function ensureSession(meta?: { useCase?: string; filePath?: string }): Promise<string> {
    if (sessionDir) return sessionDir;
    const useCase = meta?.useCase ?? 'ai_call';
    const stem = `${stampNow()}_${useCase}_${safePathStem(meta?.filePath)}`;
    sessionDir = path.join(args.projectRoot, '.thonnas', 'tmp', 'ai-debug', stem);
    await fs.ensureDir(sessionDir);
    return sessionDir;
  }

  return {
    async onStart(info) {
      sessionDir = undefined;
      const dir = await ensureSession(info.meta);
      const useCase = info.meta?.useCase ?? 'ai_call';
      const file = info.meta?.filePath ?? '';
      Logger.info(
        `[ai-debug] ${timeLabel()} ${useCase} START model=${info.model}` +
          ` timeout=${info.timeoutSecs ?? '?'}s provider=${args.providerKey}` +
          (file ? ` file=${file}` : ''),
      );
      await fs.writeFile(
        path.join(dir, 'meta.txt'),
        [
          `provider: ${args.providerKey}`,
          `model: ${info.model}`,
          `timeoutSecs: ${info.timeoutSecs ?? ''}`,
          `useCase: ${info.meta?.useCase ?? ''}`,
          `filePath: ${info.meta?.filePath ?? ''}`,
          `started: ${new Date().toISOString()}`,
        ].join('\n') + '\n',
        'utf-8',
      );
    },

    async onRequest(info) {
      const dir = await ensureSession(info.meta);
      const useCase = info.meta?.useCase ?? 'ai_call';
      const systemPath = path.join(dir, 'request.system.txt');
      const userPath = path.join(dir, 'request.user.txt');
      await fs.writeFile(systemPath, info.system ?? '', 'utf-8');
      await fs.writeFile(userPath, info.user ?? '', 'utf-8');
      Logger.info(`[ai-debug] ${timeLabel()} ${useCase} REQUEST written → ${userPath}`);
    },

    async onEnd(info) {
      const dir = await ensureSession(info.meta);
      const useCase = info.meta?.useCase ?? 'ai_call';
      const responsePath = path.join(dir, 'response.txt');
      await fs.writeFile(responsePath, info.response ?? '', 'utf-8');
      Logger.info(
        `[ai-debug] ${timeLabel()} ${useCase} END latency=${info.latencyMs}ms → ${responsePath}`,
      );
      sessionDir = undefined;
    },

    async onError(info) {
      const dir = await ensureSession(info.meta);
      const useCase = info.meta?.useCase ?? 'ai_call';
      await fs.writeFile(
        path.join(dir, 'error.txt'),
        `${info.error}\nlatencyMs=${info.latencyMs}\n`,
        'utf-8',
      );
      if (info.rawResponse) {
        await fs.writeFile(path.join(dir, 'response.partial.txt'), info.rawResponse, 'utf-8');
      }
      Logger.info(
        `[ai-debug] ${timeLabel()} ${useCase} ERROR ${info.error} (${info.latencyMs}ms)`,
      );
      sessionDir = undefined;
    },
  };
}

