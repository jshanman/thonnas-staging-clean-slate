/**
 * Derives the config namespace key from a module `thonnas-config.json` path.
 * Only paths under `src/modules/` are passed by aggregate scripts (first segment = namespace).
 */
// @intent Map module config file paths to ThonnasConfig namespace roots for aggregation scripts
import * as path from 'path';

export function extractModuleNamespaceFromConfigPath(configPath: string): string {
  const cwd = process.cwd();
  const abs = path.resolve(configPath);
  const modulesRoot = path.join(cwd, 'src', 'modules');

  const relModules = path.relative(modulesRoot, abs);
  if (relModules && !relModules.startsWith('..') && !path.isAbsolute(relModules)) {
    return relModules.split(path.sep)[0];
  }

  throw new Error(`Cannot derive module namespace from config path: ${configPath}`);
}

