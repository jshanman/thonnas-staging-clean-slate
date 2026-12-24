import crypto from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

export interface DockerBuildConfig {
  dockerfilePath: string;
  contextDir: string;
  target?: string;
  /** Named build contexts (BuildKit `--build-context name=path`), resolved to absolute paths. */
  buildContexts?: Record<string, string>;
}

// @intent docker.buildContext.<name> extras entries (e.g. "docker.buildContext.contracts-lib") declare
// BuildKit named build contexts a Dockerfile's `COPY --from=<name>` expects -- without these, Docker
// treats an unrecognized named context as a registry pull and fails with "pull access denied".
// Values are resolved relative to projectRoot (the lib/component tree being copied in usually lives
// outside the component's own dir, e.g. under .thonnas/libs/).
function resolveBuildContexts(
  extras: Record<string, unknown> | undefined,
  projectRoot: string | undefined,
): Record<string, string> | undefined {
  if (!extras) return undefined;
  const entries = Object.entries(extras).filter(
    ([key, value]) => key.startsWith('docker.buildContext.') && typeof value === 'string' && value.trim(),
  );
  if (entries.length === 0) return undefined;
  const base = projectRoot ?? process.cwd();
  const result: Record<string, string> = {};
  for (const [key, value] of entries) {
    const name = key.slice('docker.buildContext.'.length);
    result[name] = path.resolve(base, (value as string).trim());
  }
  return result;
}

// @intent Convention-based: a Dockerfile at the component's root means it builds on apply; no manifest opt-in needed
export function resolveDockerBuildConfig(
  componentDir: string,
  extras?: Record<string, unknown>,
  projectRoot?: string,
): DockerBuildConfig | undefined {
  const overrideDockerfile =
    typeof extras?.dockerfilePath === 'string' ? extras.dockerfilePath.trim() : '';
  const overrideContext = typeof extras?.dockerContext === 'string' ? extras.dockerContext.trim() : '';
  const overrideTarget = typeof extras?.dockerTarget === 'string' ? extras.dockerTarget.trim() : undefined;
  const dockerfilePath = overrideDockerfile
    ? path.resolve(componentDir, overrideDockerfile)
    : path.join(componentDir, 'Dockerfile');
  if (!existsSync(dockerfilePath)) return undefined;
  const contextDir = overrideContext ? path.resolve(componentDir, overrideContext) : componentDir;
  const buildContexts = resolveBuildContexts(extras, projectRoot);
  return { dockerfilePath, contextDir, target: overrideTarget || undefined, buildContexts };
}

const ALWAYS_IGNORED_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '.thonnas']);

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// @intent Minimal .dockerignore matcher (exact path, directory prefix, or single-level '*' glob) -- no new dependency
const isIgnored = (relativePath: string, patterns: string[]): boolean => {
  const normalized = relativePath.replace(/\\/g, '/');
  return patterns.some((raw) => {
    const pattern = raw.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
    if (!pattern) return false;
    if (pattern === normalized) return true;
    if (normalized.startsWith(`${pattern}/`)) return true;
    if (pattern.includes('*')) {
      const regex = new RegExp(`^${pattern.split('*').map(escapeRegExp).join('.*')}$`);
      return regex.test(normalized);
    }
    return false;
  });
};

const parseDockerignore = (contextDir: string): string[] => {
  const ignorePath = path.join(contextDir, '.dockerignore');
  if (!existsSync(ignorePath)) return [];
  return readFileSync(ignorePath, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
};

const collectFiles = (dir: string, baseDir: string, ignorePatterns: string[], out: string[]): void => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (ALWAYS_IGNORED_DIRS.has(entry.name)) continue;
    const absolute = path.join(dir, entry.name);
    const relative = path.relative(baseDir, absolute);
    if (isIgnored(relative, ignorePatterns)) continue;
    if (entry.isDirectory()) {
      collectFiles(absolute, baseDir, ignorePatterns, out);
    } else if (entry.isFile()) {
      out.push(absolute);
    }
  }
};

// @intent Deterministic content hash of a component's Docker build inputs, so apply can skip an
// unchanged image and release can derive the identical tag from on-disk source with no stored pointer
export function computeBuildContextHash(config: DockerBuildConfig): string {
  const ignorePatterns = parseDockerignore(config.contextDir);
  const files: string[] = [];
  collectFiles(config.contextDir, config.contextDir, ignorePatterns, files);
  if (!files.includes(config.dockerfilePath) && existsSync(config.dockerfilePath)) {
    files.push(config.dockerfilePath);
  }
  const sorted = [...new Set(files)].sort();
  const hash = crypto.createHash('sha256');
  for (const file of sorted) {
    const relative = path.relative(config.contextDir, file).replace(/\\/g, '/');
    hash.update(relative);
    hash.update('\0');
    hash.update(readFileSync(file));
    hash.update('\0');
  }
  // @intent Named build contexts (e.g. a lib copied in via COPY --from=<name>) are also build inputs --
  // a change there must also bust the tag, or apply would keep "skip, already up to date" forever.
  for (const name of Object.keys(config.buildContexts ?? {}).sort()) {
    const contextPath = config.buildContexts![name];
    if (!existsSync(contextPath)) continue;
    const contextFiles: string[] = [];
    if (statSync(contextPath).isDirectory()) {
      collectFiles(contextPath, contextPath, [], contextFiles);
    } else {
      contextFiles.push(contextPath);
    }
    for (const file of [...new Set(contextFiles)].sort()) {
      const relative = statSync(contextPath).isDirectory() ? path.relative(contextPath, file) : path.basename(file);
      hash.update(`${name}:${relative.replace(/\\/g, '/')}`);
      hash.update('\0');
      hash.update(readFileSync(file));
      hash.update('\0');
    }
  }
  return hash.digest('hex').slice(0, 12);
}

export function buildContextImageTag(config: DockerBuildConfig): string {
  return `src-${computeBuildContextHash(config)}`;
}

