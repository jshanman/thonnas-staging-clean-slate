import * as fs from 'fs-extra';
import * as path from 'path';

/**
 * @intent Optional, free-form monetization intent for a package, read from the publisher repo's
 * root thonnas-package.json (package_type "project"/"module" there) -- never the nested
 * thonnas-package.json that actually ships (components/libs: components/{name}/ or lib/, copied
 * or staged into the tarball; modules: regenerated fresh from thonnas-package.module.json). It
 * flows only into the package's .meta.json sidecar, which thonnas-cli's publish command forwards
 * to the registry out of band. Deliberately untyped beyond "it's a JSON object" -- the marketplace
 * API is free to recognize new monetization types over time without a CLI release gating that.
 */
export async function readPackageMonetization(repoRoot: string): Promise<Record<string, unknown> | undefined> {
  const filePath = path.join(repoRoot, 'thonnas-package.json');
  try {
    const raw = await fs.readJson(filePath);
    const monetization = raw?.monetization;
    return monetization && typeof monetization === 'object' && !Array.isArray(monetization) ? monetization : undefined;
  } catch (error: any) {
    if (error?.code === 'ENOENT') return undefined;
    throw new Error(`Failed to read thonnas-package.json at ${filePath}: ${error.message}`);
  }
}

