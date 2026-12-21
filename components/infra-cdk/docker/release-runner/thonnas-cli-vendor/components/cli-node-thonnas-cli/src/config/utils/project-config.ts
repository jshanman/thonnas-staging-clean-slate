import fs from 'node:fs/promises';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

/** User-provided config keyed by env; "default" holds fallback values overridden by env-specific. */
export interface ProjectConfigFile {
  default?: Record<string, string>;
  [env: string]: Record<string, string> | undefined;
}

const PROJECT_CONFIG_PATH = 'project/config.json';

const THONNAS_PROJECT_NAME_KEY = 'THONNAS_PROJECT_NAME';

/**
 * Resolve project display name: same rules as config-thonnas builtin THONNAS_PROJECT_NAME
 * (project/config.json then root thonnas-package.json `name`).
 */
// @intent Align run/start child env with resolution-engine THONNAS_PROJECT_NAME builtin
export async function resolveThonnasProjectName(
  projectRoot: string,
  env: string = process.env.THONNAS_ENV ?? 'development',
): Promise<string | undefined> {
  const projectConfig = await loadProjectConfig(projectRoot);
  const fromConfig =
    getProjectConfigValue(projectConfig, 'default', THONNAS_PROJECT_NAME_KEY) ??
    getProjectConfigValue(projectConfig, env, THONNAS_PROJECT_NAME_KEY);
  if (fromConfig) return fromConfig;
  try {
    const pkgPath = path.join(projectRoot, 'thonnas-package.json');
    const raw = await fs.readFile(pkgPath, 'utf8');
    const pkg = JSON.parse(raw) as { name?: string };
    return typeof pkg?.name === 'string' ? pkg.name : undefined;
  } catch {
    return undefined;
  }
}

// @intent Load project/config.json; returns empty structure if missing
export async function loadProjectConfig(projectRoot: string): Promise<ProjectConfigFile> {
  const filePath = path.join(projectRoot, PROJECT_CONFIG_PATH);
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw) as ProjectConfigFile;
    if (typeof parsed !== 'object' || parsed === null) {
      return { default: {} };
    }
    return parsed;
  } catch {
    return { default: {} };
  }
}

// @intent Get value from project config: env-specific overrides default
export function getProjectConfigValue(
  config: ProjectConfigFile,
  env: string,
  key: string,
): string | undefined {
  const envVals = config[env];
  if (envVals && typeof envVals[key] === 'string') {
    return envVals[key];
  }
  const defaultVals = config.default;
  if (defaultVals && typeof defaultVals[key] === 'string') {
    return defaultVals[key];
  }
  return undefined;
}

/**
 * Same as {@link resolveThonnasProjectName} for sync callers (e.g. config generator scripts).
 */
// @intent Mirror async THONNAS_PROJECT_NAME resolution without async loadProjectConfig
export function resolveThonnasProjectNameSync(
  projectRoot: string,
  env: string = process.env.THONNAS_ENV ?? 'development',
): string | undefined {
  const filePath = path.join(projectRoot, PROJECT_CONFIG_PATH);
  try {
    if (existsSync(filePath)) {
      const raw = readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw) as ProjectConfigFile;
      if (typeof parsed === 'object' && parsed !== null) {
        const fromConfig =
          getProjectConfigValue(parsed, 'default', THONNAS_PROJECT_NAME_KEY) ??
          getProjectConfigValue(parsed, env, THONNAS_PROJECT_NAME_KEY);
        if (fromConfig) return fromConfig;
      }
    }
  } catch {
    /* fall through to package name */
  }
  try {
    const pkgPath = path.join(projectRoot, 'thonnas-package.json');
    const raw = readFileSync(pkgPath, 'utf8');
    const pkg = JSON.parse(raw) as { name?: string };
    return typeof pkg?.name === 'string' ? pkg.name : undefined;
  } catch {
    return undefined;
  }
}

// @intent Get value for this env only (no default fallback). Use when deciding whether to prompt in setup.
export function getProjectConfigValueEnvOnly(
  config: ProjectConfigFile,
  env: string,
  key: string,
): string | undefined {
  const envVals = config[env];
  if (envVals && typeof envVals[key] === 'string') {
    return envVals[key];
  }
  return undefined;
}

// @intent Set value in project config for an env (used for both user-provided and generated config)
export function setProjectConfigValue(
  config: ProjectConfigFile,
  env: string,
  key: string,
  value: string,
): void {
  if (!config[env]) {
    (config as Record<string, Record<string, string>>)[env] = {};
  }
  config[env]![key] = value;
}

// @intent Save project/config.json
export async function saveProjectConfig(
  projectRoot: string,
  config: ProjectConfigFile,
): Promise<void> {
  const filePath = path.join(projectRoot, PROJECT_CONFIG_PATH);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(config, null, 2), 'utf8');
}

