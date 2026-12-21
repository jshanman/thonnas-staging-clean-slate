import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';

/** Placeholder used only for the development env, which has no real DNS to manage. */
export const FALLBACK_ROOT_DOMAIN = 'example.local';

const isDevelopmentEnv = (env: string): boolean => env.trim().toLowerCase() === 'development';

const requireRootDomainMessage = (env: string): string =>
  `Root domain is not set for env "${env}". Non-development environments require ` +
  '"thonnas.root_domain" in the project\'s thonnas-package.json (under the "thonnas" key), e.g.:\n' +
  '  { "thonnas": { "root_domain": "example.com" } }\n' +
  'or a THONNAS_ROOT_DOMAIN environment variable override. Set it and re-run this command.';

/** Matches thonnas-secrets.json internal secret that stores the compose-host git PAT/password. */
export const DEFAULT_GIT_PASSWORD_SECRET_NAME = 'GIT_CLONE_PASSWORD';

interface ThonnasPackageJson {
  name?: string;
  thonnas?: {
    root_domain?: string;
  };
}

const readThonnasPackageJson = async (projectRoot: string): Promise<ThonnasPackageJson | undefined> => {
  try {
    const pkgPath = path.join(projectRoot, 'thonnas-package.json');
    const contents = await fs.readFile(pkgPath, 'utf8');
    return JSON.parse(contents);
  } catch {
    return undefined;
  }
};

// @intent Read default root domain from thonnas-package.json when available
export const readRootDomainFromThonnasPackage = async (projectRoot: string): Promise<string | undefined> => {
  const pkg = await readThonnasPackageJson(projectRoot);
  const rootDomain = pkg?.thonnas?.root_domain;
  if (typeof rootDomain === 'string' && rootDomain.trim().length > 0) {
    return rootDomain.trim();
  }
  return undefined;
};

const readThonnasPackageJsonSync = (projectRoot: string): ThonnasPackageJson | undefined => {
  try {
    const pkgPath = path.join(projectRoot, 'thonnas-package.json');
    const contents = fsSync.readFileSync(pkgPath, 'utf8');
    return JSON.parse(contents);
  } catch {
    return undefined;
  }
};

// @intent Sync counterpart of readRootDomainFromThonnasPackage for callers that cannot go async
// (release's load-target.ts is sync throughout).
export const readRootDomainFromThonnasPackageSync = (projectRoot: string): string | undefined => {
  const pkg = readThonnasPackageJsonSync(projectRoot);
  const rootDomain = pkg?.thonnas?.root_domain;
  if (typeof rootDomain === 'string' && rootDomain.trim().length > 0) {
    return rootDomain.trim();
  }
  return undefined;
};

// @intent Single source of truth for root domain: THONNAS_ROOT_DOMAIN env override, else
// thonnas-package.json's thonnas.root_domain. No CLI flag, no silent per-call-site fallback.
export const resolveRootDomain = async (projectRoot: string): Promise<string | undefined> => {
  const fromEnv = process.env.THONNAS_ROOT_DOMAIN?.trim();
  if (fromEnv) return fromEnv;
  return readRootDomainFromThonnasPackage(projectRoot);
};

export const resolveRootDomainSync = (projectRoot: string): string | undefined => {
  const fromEnv = process.env.THONNAS_ROOT_DOMAIN?.trim();
  if (fromEnv) return fromEnv;
  return readRootDomainFromThonnasPackageSync(projectRoot);
};

// @intent Hard-require a root domain for any non-development env. Throws a loud, actionable
// error instead of silently deploying under FALLBACK_ROOT_DOMAIN. Returns undefined (not an
// error) for development, which has no real DNS to manage; callers that need a placeholder there
// fall back to FALLBACK_ROOT_DOMAIN themselves.
export const requireRootDomain = async (projectRoot: string, env: string): Promise<string | undefined> => {
  const resolved = await resolveRootDomain(projectRoot);
  if (resolved) return resolved;
  if (isDevelopmentEnv(env)) return undefined;
  throw new Error(requireRootDomainMessage(env));
};

// @intent Resolve project name for stack prefix: env var > project/config.json > root thonnas-package.json name
export const resolveProjectName = async (projectRoot: string, env: string): Promise<string | undefined> => {
  if (process.env.THONNAS_PROJECT_NAME?.trim()) {
    return process.env.THONNAS_PROJECT_NAME.trim();
  }
  try {
    const configPath = path.join(projectRoot, 'project', 'config.json');
    const raw = await fs.readFile(configPath, 'utf8');
    const config = JSON.parse(raw) as Record<string, Record<string, string>>;
    const envConfig = config[env] ?? config.default ?? config;
    const name = envConfig?.THONNAS_PROJECT_NAME ?? config.default?.THONNAS_PROJECT_NAME;
    if (typeof name === 'string' && name.trim()) return name.trim();
  } catch {
    // missing or invalid project/config.json — fall through to thonnas-package.json
  }
  const pkg = await readThonnasPackageJson(projectRoot);
  const name = pkg?.name;
  if (typeof name === 'string' && name.trim()) return name.trim();
  return undefined;
};




