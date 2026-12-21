/**
 * Lib-dependency resolution: @thonnas/* deps install as sibling libs under
 * `.thonnas/libs/{key}` (never nested node_modules). Full require() resolution
 * is covered by a child-process smoke (Jest cannot use registerHooks).
 */
import * as os from 'os';
import * as fs from 'fs-extra';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { installLibDependencies } from '../lib-installer';
import type { LoadedPackage } from '../package-loader';
import { resolveThonnasLibRequest } from '../ai-provider-host/thonnas-lib-resolve';
import {
  MOCK_CORE_KEY,
  MOCK_CORE_NAME,
  MOCK_DEFAULT_MODEL,
  MOCK_PROVIDER_KEY,
  MOCK_PROVIDER_NAME,
  writeMockCorePackage,
  writeMockProviderPackage,
} from '../../../test/helpers/mock-lib-graph';

const SMOKE = path.resolve(
  __dirname,
  '../ai-provider-host/__tests__/fixtures/ai-lib-resolve.smoke.cjs',
);

describe('installLibDependencies + sibling lib resolve', () => {
  let libsDir: string;
  let libRoot: string;
  let coreExtracted: string;

  beforeEach(async () => {
    libsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-libs-'));
    libRoot = path.join(libsDir, MOCK_PROVIDER_KEY);
    coreExtracted = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-mock-core-'));
    await writeMockProviderPackage(libRoot);
    await writeMockCorePackage(coreExtracted);
  });

  afterEach(async () => {
    await fs.remove(libsDir);
    await fs.remove(coreExtracted);
  });

  it('installs core as a sibling lib with no nested node_modules', async () => {
    const loaded = {
      name: MOCK_PROVIDER_NAME,
      version: '1.0.0',
      thonnasPackage: await fs.readJson(path.join(libRoot, 'thonnas-package.json')),
    } as unknown as LoadedPackage;

    const installed = await installLibDependencies(loaded, {
      libRoot,
      resolveDep: async (name) =>
        ({
          name,
          version: '1.0.0',
          extractedPath: coreExtracted,
          thonnasPackage: await fs.readJson(path.join(coreExtracted, 'thonnas-package.json')),
        }) as unknown as LoadedPackage,
    });

    expect(installed.map((d) => d.name)).toContain(MOCK_CORE_NAME);
    expect(installed[0].key).toBe(MOCK_CORE_KEY);
    expect(fs.existsSync(path.join(libsDir, MOCK_CORE_KEY, 'dist', 'index.js'))).toBe(true);
    expect(fs.existsSync(path.join(libRoot, 'node_modules', '@thonnas', 'mock-core'))).toBe(false);
    expect(resolveThonnasLibRequest(libsDir, MOCK_CORE_NAME)).toBe(
      path.join(libsDir, MOCK_CORE_KEY, 'dist', 'index.js'),
    );
  });

  it('loads provider runtime via child-process registerHooks smoke (no nested node_modules)', async () => {
    const loaded = {
      name: MOCK_PROVIDER_NAME,
      version: '1.0.0',
      thonnasPackage: await fs.readJson(path.join(libRoot, 'thonnas-package.json')),
    } as unknown as LoadedPackage;
    await installLibDependencies(loaded, {
      libRoot,
      resolveDep: async (name) =>
        ({
          name,
          version: '1.0.0',
          extractedPath: coreExtracted,
          thonnasPackage: await fs.readJson(path.join(coreExtracted, 'thonnas-package.json')),
        }) as unknown as LoadedPackage,
    });

    const result = spawnSync(process.execPath, [SMOKE, libsDir, MOCK_PROVIDER_KEY], {
      encoding: 'utf8',
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/"ok":true/);
    expect(result.stdout).toContain(MOCK_DEFAULT_MODEL);
  });

  it('ignores non-@thonnas dependencies', async () => {
    const loaded = {
      name: '@thonnas/x',
      version: '0.1.0',
      thonnasPackage: { dependencies: { lodash: '^4.0.0' } },
    } as unknown as LoadedPackage;
    const installed = await installLibDependencies(loaded, {
      libRoot,
      resolveDep: async () => {
        throw new Error('should not resolve non-@thonnas deps');
      },
    });
    expect(installed).toEqual([]);
  });
});

