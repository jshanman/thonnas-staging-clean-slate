// @intent Normalize marketplace module patches to project-root component paths.
export function toProjectRootModulePatchPath(componentKey: string, targetPath: string): string {
  const normalized = targetPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (normalized.startsWith(`components/${componentKey}/`)) {
    return normalized;
  }
  if (normalized.startsWith('components/')) {
    return normalized;
  }
  return `components/${componentKey}/${normalized}`;
}

// @intent Rewrite module patch headers without double-prefixing component paths.
export function rewriteModulePatchContentToProjectRoot(
  componentKey: string,
  patchContent: string,
): string {
  return patchContent
    .split(/\r?\n/)
    .map((line) => rewritePatchHeaderLine(componentKey, line))
    .join('\n');
}

// @intent Force single-file module patches to use their manifest target path.
export function rewritePatchContentToTargetPath(targetPath: string, patchContent: string): string {
  const normalizedTargetPath = targetPath.replace(/\\/g, '/').replace(/^\/+/, '');
  return patchContent
    .split(/\r?\n/)
    .map((line) => rewritePatchHeaderLineToTarget(normalizedTargetPath, line))
    .join('\n');
}

// @intent Detect new-file module patches even when manifest metadata is stale.
export function isCreatePatchContent(patchContent: string): boolean {
  return patchContent
    .split(/\r?\n/)
    .some((line) => line === '--- /dev/null' || line.startsWith('--- /dev/null'));
}

// @intent Accept legacy module diff operation names at install time.
export function normalizeModulePatchOperation(operation: string): 'create' | 'modify' | 'delete' {
  if (operation === 'patch') {
    return 'modify';
  }
  return operation as 'create' | 'modify' | 'delete';
}

function rewritePatchHeaderLineToTarget(targetPath: string, line: string): string {
  if (line.startsWith('diff --git ')) {
    return `diff --git a/${targetPath} b/${targetPath}`;
  }

  const fileHeaderMatch = line.match(/^(---|\+\+\+)\s+(.+)$/);
  if (!fileHeaderMatch) {
    return line;
  }

  const [, marker, rawPath] = fileHeaderMatch;
  if (rawPath === '/dev/null' || rawPath.startsWith('/dev/null')) {
    return line;
  }

  const prefix = marker === '---' ? 'a' : 'b';
  return `${marker} ${prefix}/${targetPath}`;
}

function rewritePatchHeaderLine(componentKey: string, line: string): string {
  const diffMatch = line.match(/^diff --git a\/(.+) b\/(.+)$/);
  if (diffMatch) {
    return `diff --git a/${scopePatchPath(componentKey, diffMatch[1])} b/${scopePatchPath(componentKey, diffMatch[2])}`;
  }

  const fileHeaderMatch = line.match(/^(---|\+\+\+)\s+(.+)$/);
  if (!fileHeaderMatch) {
    return line;
  }

  const [, marker, rawPath] = fileHeaderMatch;
  if (rawPath === '/dev/null' || rawPath.startsWith('/dev/null')) {
    return line;
  }

  const prefixMatch = rawPath.match(/^([ab]\/)(.+)$/);
  if (prefixMatch) {
    return `${marker} ${prefixMatch[1]}${scopePatchPath(componentKey, prefixMatch[2])}`;
  }

  return `${marker} ${scopePatchPath(componentKey, rawPath)}`;
}

function scopePatchPath(componentKey: string, patchPath: string): string {
  return toProjectRootModulePatchPath(componentKey, patchPath);
}

