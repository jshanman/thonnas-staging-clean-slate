/// <reference types="jest" />
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { listModuleHostComponentKeys, readSelectedHostNestedManifest } from '../module-nested-manifest';
import type { LoadedPackage } from '../package-loader';

describe('module-nested-manifest', () => {
  let extractedPath: string;

  beforeEach(async () => {
    extractedPath = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-nested-manifest-'));
  });

  afterEach(async () => {
    await fs.remove(extractedPath);
  });

  function loadedPackage(): LoadedPackage {
    return {
      name: '@thonnas/tm-user-count',
      version: '0.1.0',
      metadata: {} as any,
      manifest: { version: '1.0', package: '@thonnas/tm-user-count', package_version: '0.1.0', patches: [] },
      extractedPath,
      thonnasPackage: { name: '@thonnas/tm-user-count', version: '0.1.0' },
    };
  }

  it('returns dependencies for a host key present in component-manifests.json', async () => {
    await fs.outputJson(path.join(extractedPath, 'component-manifests.json'), {
      'api-go': { dependencies: { '@thonnas/queue-mqtt': '^0.1.0' } },
      'mobile-flutter': { dependencies: {} },
    });

    const result = await readSelectedHostNestedManifest(loadedPackage(), 'api-go');
    expect(result).toEqual({ dependencies: { '@thonnas/queue-mqtt': '^0.1.0' } });
  });

  it('returns undefined for a host key absent from the index', async () => {
    await fs.outputJson(path.join(extractedPath, 'component-manifests.json'), {
      'api-go': { dependencies: { '@thonnas/queue-mqtt': '^0.1.0' } },
    });

    const result = await readSelectedHostNestedManifest(loadedPackage(), 'web-angular');
    expect(result).toBeUndefined();
  });

  it('returns undefined when component-manifests.json is missing', async () => {
    const result = await readSelectedHostNestedManifest(loadedPackage(), 'api-go');
    expect(result).toBeUndefined();
  });

  it('returns undefined when component-manifests.json is malformed, not a throw', async () => {
    await fs.outputFile(path.join(extractedPath, 'component-manifests.json'), 'not json');
    await expect(readSelectedHostNestedManifest(loadedPackage(), 'api-go')).resolves.toBeUndefined();
  });

  it('lists every host component key present in the index', async () => {
    await fs.outputJson(path.join(extractedPath, 'component-manifests.json'), {
      'api-go': { dependencies: {} },
      'mobile-flutter': { dependencies: {} },
    });

    const keys = await listModuleHostComponentKeys(loadedPackage());
    expect(keys.sort()).toEqual(['api-go', 'mobile-flutter']);
  });

  it('lists no host keys when component-manifests.json is missing', async () => {
    const keys = await listModuleHostComponentKeys(loadedPackage());
    expect(keys).toEqual([]);
  });
});

