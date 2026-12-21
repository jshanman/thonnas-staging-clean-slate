import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { Logger } from '../../lib/logger';
import { scriptInvocation } from '../../lib/guide-verify';
import type { ScriptOrUserProvidedSourceType } from '../utils/source-type';
import { resolveThonnasProjectNameSync } from '../utils/project-config';

export class ScriptLookupCache {
  private results = new Map<string, Record<string, string>>();

  get(key: string): Record<string, string> | undefined {
    return this.results.get(key);
  }

  set(key: string, value: Record<string, string>): void {
    this.results.set(key, value);
  }
}

export interface ScriptLookupContext {
  spec: ScriptOrUserProvidedSourceType;
  secretName: string;
  env: string;
  componentDir?: string;
  projectRoot: string;
  cache: ScriptLookupCache;
}

// @intent Parse lookup stdout as a JSON object of secret name to value
export function parseLookupStdout(stdout: string): Record<string, string> {
  const trimmed = stdout.trim();
  if (!trimmed) return {};
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (value === undefined || value === null) continue;
      const text = String(value).trim();
      if (text) out[key] = text;
    }
    return out;
  } catch {
    return {};
  }
}

function cacheKey(spec: ScriptOrUserProvidedSourceType, componentDir: string, env: string): string {
  return `${componentDir}\0${spec.script}\0${env}\0${JSON.stringify(spec.args ?? {})}`;
}

// @intent Run the package lookup script once per script/env; never print secret values
export function lookupScriptSecretValue(context: ScriptLookupContext): string | undefined {
  const { spec, secretName, env, componentDir, projectRoot, cache } = context;
  if (!componentDir) {
    Logger.warn(
      `script-or-user-provided lookup skipped for ${secretName}: package directory is unknown`,
    );
    return undefined;
  }
  const key = cacheKey(spec, componentDir, env);
  let map = cache.get(key);
  if (!map) {
    map = runLookupScript(spec, { componentDir, env, projectRoot, secretName });
    cache.set(key, map);
  }
  const value = map[secretName]?.trim();
  return value || undefined;
}

function runLookupScript(
  spec: ScriptOrUserProvidedSourceType,
  context: { componentDir: string; env: string; projectRoot: string; secretName: string },
): Record<string, string> {
  const scriptPath = path.resolve(context.componentDir, spec.script);
  try {
    const env: NodeJS.ProcessEnv = { ...process.env };
    env.THONNAS_ENV = context.env ?? env.THONNAS_ENV ?? 'development';
    env.THONNAS_EXPORT_NAME = context.secretName;
    env.THONNAS_GENERATOR_ARGS = spec.args ? JSON.stringify(spec.args) : '{}';
    env.THONNAS_COMPONENT_DIR = context.componentDir;
    env.THONNAS_PROJECT_ROOT = context.projectRoot;
    const projectName = resolveThonnasProjectNameSync(context.projectRoot, env.THONNAS_ENV);
    if (projectName) env.THONNAS_PROJECT_NAME = projectName;

    // @intent P7: no shell, so a script path with spaces or quotes cannot be split or interpreted
    const invocation = scriptInvocation(scriptPath);
    const stdout = execFileSync(invocation.command, invocation.args, {
      encoding: 'utf-8',
      env,
      timeout: 10000,
      shell: false,
      windowsHide: true,
    });
    return parseLookupStdout(stdout);
  } catch {
    Logger.warn(
      `script-or-user-provided lookup "${spec.script}" failed; will prompt if the value is still missing`,
    );
    return {};
  }
}

