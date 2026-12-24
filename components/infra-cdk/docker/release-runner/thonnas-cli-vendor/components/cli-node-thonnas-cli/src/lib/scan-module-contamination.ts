/**
 * Scan component sources for tm-* module references outside allowed wiring paths.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { isPathIgnoredByGitignore, isPathIgnoredByThonnasIgnore } from './copy-with-gitignore';
import { ModuleReferencingFileEntry } from './discovery';
import { PackageParser } from './package-parser';
import {
  filterReferencingFilesToEffectiveWiring,
  isNonWiringDenylisted,
  isUnderInstalledModulePath,
  isWiringPath,
  normalizeComponentRelativePath,
  resolveEffectiveWiringPaths,
  WiringPathResolution,
} from './resolve-effective-wiring-paths';

export interface ContaminationHit {
  relativePath: string;
  line: number;
  match: string;
  reason: 'non-wiring' | 'post-strip-wiring-not-clean';
}

export interface ContaminationScanOptions {
  componentRoot: string;
  modulePath?: string;
  wiringResolution: WiringPathResolution;
  /** When true, wiring files must also be clean (post-extract Pass B) */
  requireCleanWiring?: boolean;
}

export const CONTAMINATION_ERROR_PREFIX = 'EXTRACTION FAILED: non-wiring module contamination';

const BINARY_SKIP_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.ico', '.webp', '.svg', '.avif',
  '.pdf', '.woff', '.woff2', '.ttf', '.eot', '.otf',
  '.zip', '.tar', '.gz', '.tgz', '.bz2', '.xz', '.7z', '.rar',
  '.exe', '.dll', '.so', '.dylib', '.bin',
]);

// @intent Skip whole-line comments without parsing language syntax
export function isCommentOnlySourceLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) {
    return true;
  }
  return (
    trimmed.startsWith('//') ||
    trimmed.startsWith('#') ||
    trimmed.startsWith('*') ||
    trimmed.startsWith('/*') ||
    trimmed.startsWith('*/')
  );
}

// @intent Find bounded tm-* references on non-comment lines (language-agnostic text scan)
export function findContaminationMatchesInCode(content: string): Array<{ line: number; match: string }> {
  const lines = content.split('\n');
  const hits: Array<{ line: number; match: string }> = [];
  const patterns: RegExp[] = [
    /(^|[^A-Za-z0-9_-])(tm-[a-z0-9][a-z0-9-]*)(?=$|[^A-Za-z0-9_-])/g,
    /(@thonnas\/tm-[a-z0-9][a-z0-9-]*)/g,
    /(\/modules\/tm-[a-z0-9][a-z0-9-]*)/g,
  ];

  for (let i = 0; i < lines.length; i++) {
    if (isCommentOnlySourceLine(lines[i])) {
      continue;
    }
    const line = lines[i];
    for (const pattern of patterns) {
      pattern.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(line)) !== null) {
        const captured = match[2] ?? match[1] ?? match[0];
        hits.push({ line: i + 1, match: captured.trim() });
      }
    }
  }
  return hits;
}

export function formatContaminationError(hits: ContaminationHit[]): string {
  const lines = hits.map(
    (hit) => `  ${hit.relativePath}:${hit.line} (${hit.reason}) ${hit.match}`,
  );
  return `${CONTAMINATION_ERROR_PREFIX}\n${lines.join('\n')}`;
}

// @intent Pre-extract scan + wiring-set filter for module/component extract commands
export async function validateAndFilterReferencingFiles(
  workspaceRoot: string,
  refs: ModuleReferencingFileEntry[],
  requireCleanWiring: boolean,
): Promise<ModuleReferencingFileEntry[]> {
  const resolutions = new Map<string, WiringPathResolution>();
  const componentNames = new Set(
    refs.filter((ref) => !ref.isRoot && ref.componentName).map((ref) => ref.componentName),
  );

  for (const componentName of componentNames) {
    const componentRoot = path.join(workspaceRoot, 'components', componentName);
    const pkgPath = path.join(componentRoot, 'thonnas-package.json');
    if (!(await fs.pathExists(pkgPath))) {
      continue;
    }
    const compPkg = await PackageParser.parseThonnasPackage(pkgPath, { strict: false });
    const resolution = await resolveEffectiveWiringPaths(componentRoot, compPkg.thonnas ?? {});
    resolutions.set(componentName, resolution);
    const hits = await scanModuleContamination({
      componentRoot,
      modulePath: compPkg.thonnas?.module_path,
      wiringResolution: resolution,
      requireCleanWiring,
    });
    if (hits.length > 0) {
      throw new Error(formatContaminationError(hits));
    }
  }

  return refs.filter((ref) => {
    if (ref.isRoot) {
      return true;
    }
    const resolution = resolutions.get(ref.componentName);
    if (!resolution) {
      return false;
    }
    return filterReferencingFilesToEffectiveWiring([ref], resolution).length > 0;
  });
}

async function walkComponentFiles(componentRoot: string): Promise<string[]> {
  const out: string[] = [];

  async function walk(dir: string): Promise<void> {
    if (!(await fs.pathExists(dir))) {
      return;
    }
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const rel = normalizeComponentRelativePath(path.relative(componentRoot, full));
      if (entry.name === 'node_modules' || entry.name === '.git') {
        continue;
      }
      if (await isPathIgnoredByGitignore(componentRoot, rel)) {
        continue;
      }
      if (await isPathIgnoredByThonnasIgnore(componentRoot, rel)) {
        continue;
      }
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        if (BINARY_SKIP_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
          continue;
        }
        out.push(full);
      }
    }
  }

  await walk(componentRoot);
  return out.sort();
}

// @intent Scan component tree and fail non-wiring files containing tm-* executable references
export async function scanModuleContamination(opts: ContaminationScanOptions): Promise<ContaminationHit[]> {
  const {
    componentRoot,
    modulePath,
    wiringResolution,
    requireCleanWiring = false,
  } = opts;
  const effectiveModulePath = modulePath ?? wiringResolution.modulePath;
  const hits: ContaminationHit[] = [];
  const files = await walkComponentFiles(componentRoot);

  for (const filePath of files) {
    const relativePath = normalizeComponentRelativePath(path.relative(componentRoot, filePath));
    if (isUnderInstalledModulePath(relativePath, effectiveModulePath)) {
      continue;
    }

    let content: string;
    try {
      content = await fs.readFile(filePath, 'utf8');
    } catch {
      continue;
    }
    if (content.includes('\0')) {
      continue;
    }

    const matches = findContaminationMatchesInCode(content);
    if (matches.length === 0) {
      continue;
    }

    const wiring = isWiringPath(wiringResolution, relativePath);
    if (wiring) {
      if (requireCleanWiring) {
        for (const match of matches) {
          hits.push({
            relativePath,
            line: match.line,
            match: match.match,
            reason: 'post-strip-wiring-not-clean',
          });
        }
      }
      continue;
    }

    for (const match of matches) {
      hits.push({
        relativePath,
        line: match.line,
        match: match.match,
        reason: 'non-wiring',
      });
    }
  }

  return hits;
}

