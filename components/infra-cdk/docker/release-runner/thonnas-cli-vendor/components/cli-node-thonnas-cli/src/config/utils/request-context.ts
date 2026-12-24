/**
 * Request-scoped project root for config-thonnas.
 * When the CLI invokes handlers with projectRoot, handlers set this so schema resolution
 * and error reporting (e.g. path.relative) use the same root instead of process.cwd().
 */

let requestProjectRoot: string | undefined;

export function setRequestProjectRoot(root: string | undefined): void {
  requestProjectRoot = root;
}

export function getRequestProjectRoot(): string | undefined {
  return requestProjectRoot;
}

