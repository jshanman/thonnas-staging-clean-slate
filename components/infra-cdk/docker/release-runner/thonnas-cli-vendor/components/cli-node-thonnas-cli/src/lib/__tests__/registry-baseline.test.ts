/**
 * Unit tests for registry-baseline (fetchComponentFileAtVersion, applyPatchToBaseline).
 */

import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs-extra';
import { ComponentBaselineCache, applyPatchToBaseline, assertPatchAppliesToBaseline, fetchComponentFileAtVersion, isMissingBaselineFileError } from '../registry-baseline';
import { PackageExtractor } from '../package-extractor';
import { RegistryClient } from '../registry-client';

describe('registry-baseline', () => {
  const originalBaselineDir = process.env.THONNAS_EXTRACT_BASELINE_DIR;

  afterEach(async () => {
    if (originalBaselineDir === undefined) {
      delete process.env.THONNAS_EXTRACT_BASELINE_DIR;
    } else {
      process.env.THONNAS_EXTRACT_BASELINE_DIR = originalBaselineDir;
    }
    jest.restoreAllMocks();
  });

  describe('ComponentBaselineCache', () => {
    it('materializes the same package once for multiple file reads', async () => {
      delete process.env.THONNAS_EXTRACT_BASELINE_DIR;
      const tempRoot = path.join(
        os.tmpdir(),
        `thonnas-baseline-cache-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      );
      const cache = new ComponentBaselineCache(tempRoot);

      const resolveSpy = jest.spyOn(RegistryClient.prototype, 'resolvePackage').mockResolvedValue({
        name: '@thonnas/api-nest',
        version: '1.0.0',
        dist: {
          tarball: 'https://registry.example.test/api-nest-1.0.0.tgz',
          shasum: 'abc123',
          size: 42,
        },
      } as any);
      const downloadSpy = jest
        .spyOn(RegistryClient.prototype, 'downloadTarball')
        .mockImplementation(async (_tarballUrl: string, downloadPath: string) => {
          await fs.outputFile(downloadPath, 'mock tarball');
          return downloadPath;
        });
      const extractSpy = jest
        .spyOn(PackageExtractor, 'extractPackage')
        .mockImplementation(async (_tarballPath: string, extractTo: string) => {
          await fs.outputFile(path.join(extractTo, 'src/app.module.ts'), 'app baseline');
          await fs.outputFile(path.join(extractTo, 'src/other.module.ts'), 'other baseline');
          return extractTo;
        });

      try {
        await expect(
          cache.readFile('@thonnas/api-nest', '1.0.0', 'src/app.module.ts'),
        ).resolves.toBe('app baseline');
        await expect(
          cache.readFile('@thonnas/api-nest', '1.0.0', 'src/other.module.ts'),
        ).resolves.toBe('other baseline');

        expect(resolveSpy).toHaveBeenCalledTimes(1);
        expect(downloadSpy).toHaveBeenCalledTimes(1);
        expect(extractSpy).toHaveBeenCalledTimes(1);
      } finally {
        await cache.cleanup();
        await fs.remove(tempRoot);
      }
    });

    it('applies only manifest-listed baseline patches and ignores stale extras', async () => {
      delete process.env.THONNAS_EXTRACT_BASELINE_DIR;
      const tempRoot = path.join(
        os.tmpdir(),
        `thonnas-baseline-manifest-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      );
      const cache = new ComponentBaselineCache(tempRoot);

      jest.spyOn(RegistryClient.prototype, 'resolvePackage').mockResolvedValue({
        name: '@thonnas/api-nest',
        version: '1.0.0',
        dist: {
          tarball: 'https://registry.example.test/api-nest-1.0.0.tgz',
          shasum: 'abc123',
          size: 42,
        },
      } as any);
      jest
        .spyOn(RegistryClient.prototype, 'downloadTarball')
        .mockImplementation(async (_tarballUrl: string, downloadPath: string) => {
          await fs.outputFile(downloadPath, 'mock tarball');
          return downloadPath;
        });
      jest
        .spyOn(PackageExtractor, 'extractPackage')
        .mockImplementation(async (_tarballPath: string, extractTo: string) => {
          const manifestPatch = `diff --git a/components/api-nest/src/app.ts b/components/api-nest/src/app.ts
new file mode 100644
index 0000000..fffffff
--- /dev/null
+++ b/components/api-nest/src/app.ts
@@ -0,0 +1 @@
+export const app = 'manifest';
`;
          const stalePatch = manifestPatch.replace('manifest', 'stale');
          await fs.outputJson(path.join(extractTo, 'patches', 'manifest.json'), {
            version: '1.0',
            patches: [
              {
                file: '001-components-api-nest-src-app-ts.patch',
                target_path: 'components/api-nest/src/app.ts',
                operation: 'create',
              },
            ],
          });
          await fs.outputFile(
            path.join(extractTo, 'patches', 'initial', '000-components-api-nest-src-app-ts.patch'),
            stalePatch,
          );
          await fs.outputFile(
            path.join(extractTo, 'patches', 'initial', '001-components-api-nest-src-app-ts.patch'),
            manifestPatch,
          );
          return extractTo;
        });

      try {
        const content = await cache.readFile('@thonnas/api-nest', '1.0.0', 'src/app.ts');
        expect(content.replace(/\r\n/g, '\n')).toBe("export const app = 'manifest';\n");
      } finally {
        await cache.cleanup();
        await fs.remove(tempRoot);
      }
    });
  });

  describe('ComponentBaselineCache with a patch-based package (FEAT-001 P5a)', () => {
    it('reads the reconstructed component file, not the tarball descriptor of the same name', async () => {
      delete process.env.THONNAS_EXTRACT_BASELINE_DIR;
      const tempRoot = path.join(
        os.tmpdir(),
        `thonnas-baseline-descriptor-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      );
      const cache = new ComponentBaselineCache(tempRoot);

      jest.spyOn(RegistryClient.prototype, 'resolvePackage').mockResolvedValue({
        name: '@thonnas/api-nest',
        version: '1.0.0',
        dist: { tarball: 'https://registry.example.test/api-nest-1.0.0.tgz', shasum: 'abc123', size: 42 },
      } as any);
      jest
        .spyOn(RegistryClient.prototype, 'downloadTarball')
        .mockImplementation(async (_tarballUrl: string, downloadPath: string) => {
          await fs.outputFile(downloadPath, 'mock tarball');
          return downloadPath;
        });
      jest
        .spyOn(PackageExtractor, 'extractPackage')
        .mockImplementation(async (_tarballPath: string, extractTo: string) => {
          // Marketplace descriptor at the package root, named like the component's npm manifest.
          await fs.outputFile(path.join(extractTo, 'package.json'), '{ "name": "@thonnas/api-nest", "main": "thonnas-package.json" }\n');
          const createPatch = `diff --git a/components/api-nest/package.json b/components/api-nest/package.json
new file mode 100644
index 0000000..fffffff
--- /dev/null
+++ b/components/api-nest/package.json
@@ -0,0 +1 @@
+{ "name": "api-nest", "scripts": { "build": "nest build" } }
`;
          await fs.outputJson(path.join(extractTo, 'patches', 'manifest.json'), {
            version: '1.0',
            patches: [{ file: '039-package-json.patch', target_path: 'components/api-nest/package.json', operation: 'create' }],
          });
          await fs.outputFile(path.join(extractTo, 'patches', 'initial', '039-package-json.patch'), createPatch);
          return extractTo;
        });

      try {
        const content = await cache.readFile('@thonnas/api-nest', '1.0.0', 'package.json');
        expect(content).toContain('"name": "api-nest"');
        expect(content).not.toContain('thonnas-package.json');
        await expect(cache.readFile('@thonnas/api-nest', '1.0.0', 'src/missing.ts')).rejects.toThrow(/File not found in package: src\/missing.ts/);
      } finally {
        await cache.cleanup();
        await fs.remove(tempRoot);
      }
    });
  });

  describe('fetchComponentFileAtVersion with THONNAS_EXTRACT_BASELINE_DIR', () => {
    let tempRoot: string;

    beforeEach(async () => {
      tempRoot = path.join(
        os.tmpdir(),
        `thonnas-local-baseline-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      );
      await fs.ensureDir(tempRoot);
      process.env.THONNAS_EXTRACT_BASELINE_DIR = tempRoot;
    });

    afterEach(async () => {
      await fs.remove(tempRoot);
    });

    it('reads files from direct package layout', async () => {
      await fs.outputFile(
        path.join(tempRoot, 'mobile-flutter', 'docs', 'module-wiring-guide.md'),
        'direct baseline content',
      );

      await expect(
        fetchComponentFileAtVersion(
          '@thonnas/mobile-flutter',
          '1.0.0',
          'docs/module-wiring-guide.md',
        ),
      ).resolves.toBe('direct baseline content');
    });

    it('reads files from component-prefixed package layout', async () => {
      await fs.outputFile(
        path.join(
          tempRoot,
          'mobile-flutter',
          'components',
          'mobile-flutter',
          'docs',
          'module-wiring-guide.md',
        ),
        'component-prefixed baseline content',
      );

      await expect(
        fetchComponentFileAtVersion(
          '@thonnas/mobile-flutter',
          '1.0.0',
          'docs/module-wiring-guide.md',
        ),
      ).resolves.toBe('component-prefixed baseline content');
    });

    it('reads components/<key>/package.json before a same-named package-root descriptor (local baseline, FEAT-001 P5a)', async () => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-local-baseline-'));
      try {
        await fs.outputFile(path.join(dir, 'api-nest', 'package.json'), '{ "name": "@thonnas/api-nest", "main": "thonnas-package.json" }\n');
        await fs.outputFile(path.join(dir, 'api-nest', 'components', 'api-nest', 'package.json'), '{ "name": "api-nest", "scripts": {} }\n');
        process.env.THONNAS_EXTRACT_BASELINE_DIR = dir;
        await expect(fetchComponentFileAtVersion('@thonnas/api-nest', '1.0.0', 'package.json')).resolves.toContain('"name": "api-nest"');
        // A plain direct layout without a components/ tree still reads the root file.
        await fs.outputFile(path.join(dir, 'other', 'package.json'), '{ "name": "other" }\n');
        await expect(fetchComponentFileAtVersion('@thonnas/other', '1.0.0', 'package.json')).resolves.toContain('"name": "other"');
      } finally {
        await fs.remove(dir);
      }
    });

    it('reports local baseline misses with THONNAS_EXTRACT_BASELINE_DIR context', async () => {
      await fs.ensureDir(path.join(tempRoot, 'mobile-flutter'));

      await expect(
        fetchComponentFileAtVersion(
          '@thonnas/mobile-flutter',
          '1.0.0',
          'docs/module-wiring-guide.md',
        ),
      ).rejects.toThrow(/Baseline file not found.*THONNAS_EXTRACT_BASELINE_DIR/);
    });
  });

  describe('applyPatchToBaseline', () => {
    it('applies a simple patch to baseline content and returns patched result', async () => {
      const baseline = 'line1\nline2\nline3\n';
      const patch = `diff --git a/f.txt b/f.txt
--- a/f.txt
+++ b/f.txt
@@ -1,3 +1,4 @@
 line1
 line2
+newline
 line3
`;
      const result = await applyPatchToBaseline(baseline, patch, 'f.txt');
      expect(result).toContain('line1');
      expect(result).toContain('line2');
      expect(result).toContain('newline');
      expect(result).toContain('line3');
      expect(result.split('\n').filter(Boolean)).toHaveLength(4);
    });

    it('throws when patch does not apply (context mismatch)', async () => {
      const baseline = 'different\ncontent\n';
      const patch = `diff --git a/f.txt b/f.txt
--- a/f.txt
+++ b/f.txt
@@ -1,3 +1,4 @@
 line1
 line2
+newline
 line3
`;
      await expect(applyPatchToBaseline(baseline, patch, 'f.txt')).rejects.toThrow(/Failed to apply wiring patch/);
    });
  });

  describe('assertPatchAppliesToBaseline', () => {
    it('passes when patch applies to baseline', async () => {
      const baseline = 'line1\nline2\nline3\n';
      const patch = `diff --git a/f.txt b/f.txt
--- a/f.txt
+++ b/f.txt
@@ -1,3 +1,4 @@
 line1
 line2
+newline
 line3
`;
      await expect(assertPatchAppliesToBaseline(baseline, patch, 'f.txt')).resolves.toBeUndefined();
    });

    it('throws when patch does not apply to baseline', async () => {
      const baseline = 'different\ncontent\n';
      const patch = `diff --git a/f.txt b/f.txt
--- a/f.txt
+++ b/f.txt
@@ -1,3 +1,4 @@
 line1
 line2
+newline
 line3
`;
      await expect(assertPatchAppliesToBaseline(baseline, patch, 'f.txt')).rejects.toThrow(
        /does not apply to registry baseline/,
      );
    });

    it('passes for create-file patches without a baseline file present', async () => {
      const patch = `--- /dev/null
+++ b/components/api-go/internal/config/cache_redis_env.go
@@ -0,0 +1,2 @@
+package config
+
`;
      await expect(assertPatchAppliesToBaseline('', patch, 'components/api-go/internal/config/cache_redis_env.go')).resolves.toBeUndefined();
    });
  });

  describe('isMissingBaselineFileError', () => {
    it('detects missing baseline file errors', () => {
      expect(isMissingBaselineFileError(new Error('File not found in package: docs/SETUP.md'))).toBe(true);
      expect(isMissingBaselineFileError(new Error('Registry fetch failed'))).toBe(false);
    });
  });
});

