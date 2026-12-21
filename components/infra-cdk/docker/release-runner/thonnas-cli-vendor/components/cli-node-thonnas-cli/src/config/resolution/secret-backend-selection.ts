import fs from 'node:fs/promises';
import path from 'node:path';
import { loadProjectConfig, type ProjectConfigFile } from '../utils/project-config';

// @intent FEAT-018 phase 5 (AC-6.9): which secret backend a project selected for an environment. The OS keychain is only the default.

export const SECRETS_BACKEND_KEY = 'THONNAS_SECRETS_BACKEND';

export interface BackendSelection {
  id: string;
  source: 'env' | 'project-env' | 'project-default';
}

/** Local environments: where the process variable and the `default` entry may select a backend. Others need their own entry. */
export function isLocalSelectionEnv(env: string): boolean {
  return env === 'development' || env === 'local' || env.startsWith('feature/') || env.startsWith('ephemeral/');
}

const clean = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

/**
 * Precedence for local envs: process variable, the env's own entry, `default`. For every other env only its own entry counts, so a stray
 * export or a `default` line can never route beta or production secrets to a local emulator.
 */
export function selectBackend(config: ProjectConfigFile, env: string, procEnv: NodeJS.ProcessEnv): BackendSelection | undefined {
  const local = isLocalSelectionEnv(env);
  if (local) {
    const fromEnv = clean(procEnv[SECRETS_BACKEND_KEY]);
    if (fromEnv) return { id: fromEnv, source: 'env' };
  }
  const own = env === 'default' ? undefined : clean(config[env]?.[SECRETS_BACKEND_KEY]);
  if (own) return { id: own, source: 'project-env' };
  if (local) {
    const fromDefault = clean(config.default?.[SECRETS_BACKEND_KEY]);
    if (fromDefault) return { id: fromDefault, source: 'project-default' };
  }
  return undefined;
}

export async function loadBackendConfig(projectRoot: string): Promise<ProjectConfigFile> {
  // @intent Review fix: a project/config.json that exists but cannot be parsed must not silently drop the selection (that would fall back to the keychain)
  const file = path.join(projectRoot, 'project', 'config.json');
  let raw: string;
  try {
    raw = await fs.readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return { default: {} };
    throw new Error(`Cannot read ${file} to find THONNAS_SECRETS_BACKEND: ${(error as Error).message}`);
  }
  try {
    JSON.parse(raw);
  } catch (error) {
    throw new Error(`project/config.json is not valid JSON (${(error as Error).message}); fix it so the secret backend selection can be read. Nothing falls back to another backend.`);
  }
  return loadProjectConfig(projectRoot);
}

