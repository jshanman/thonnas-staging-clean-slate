/**
 * Shared "path#export" handler-spec loading convention, extracted from
 * `dbmigrate-handler-registry.ts` so `journeys-impact-handler-registry.ts` (US-9) doesn't
 * duplicate it — both load a declared handler the same way, differing only in resolve-to-one
 * vs. fan-out discovery around this primitive.
 */

import path from 'node:path';
import { createRequire } from 'node:module';

declare const __filename: string;
const requireFromPath = createRequire(__filename);

export function isSea(): boolean {
  try {
    return require('node:sea').isSea();
  } catch {
    return false;
  }
}

// @intent Parse "path#export" handler specifiers into file + export tokens
export function parseHandlerSpecifier(spec: string): { file: string; exportName?: string } {
  if (spec.includes('#')) {
    const [file, exportName] = spec.split('#');
    return { file, exportName };
  }
  return { file: spec };
}

// @intent Resolve the correct function export regardless of module format (ESM vs. CJS)
export function pickExport(
  moduleNamespace: Record<string, unknown>,
  exportName: string | undefined,
  command?: string,
): unknown {
  if (exportName) {
    if (moduleNamespace[exportName]) return moduleNamespace[exportName];
    const def = moduleNamespace.default as Record<string, unknown> | undefined;
    if (def && def[exportName]) return def[exportName];
  }
  if (typeof moduleNamespace.default === 'function') return moduleNamespace.default;
  const def = moduleNamespace.default as Record<string, unknown> | undefined;
  if (command && def && def[command]) return def[command];
  if (command) return moduleNamespace[command];
  return moduleNamespace.default;
}

// @intent Dynamically import a handler module declared as "path#export", relative to unitDir —
// same SEA-aware require strategy dbmigrate-handler-registry.ts already established
export function loadHandlerModule(unitDir: string, spec: string): { file: string; exportName?: string; imported: Record<string, unknown> } {
  const { file, exportName } = parseHandlerSpecifier(spec);
  const handlerPath = path.resolve(unitDir, file);
  let imported: Record<string, unknown>;
  if (isSea()) {
    const requireFromDisk = createRequire(path.join(unitDir, 'package.json'));
    imported = requireFromDisk(handlerPath) as Record<string, unknown>;
  } else {
    imported = requireFromPath(handlerPath) as Record<string, unknown>;
  }
  return { file, exportName, imported };
}

