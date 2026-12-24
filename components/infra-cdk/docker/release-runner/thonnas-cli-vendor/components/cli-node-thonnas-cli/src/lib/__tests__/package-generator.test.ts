/// <reference types="jest" />
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { PackageGenerator } from '../package-generator';
import { ModulePackageGenerator } from '../module-package-generator';
import { PatchApplier } from '../patch-applier';
import { applyCopyArtifacts } from '../package-artifacts';

describe('package generators', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-package-generator-'));
  });

  afterEach(async () => {
    await fs.remove(tempDir);
  });

  it('cleans component dist output and excludes generated directories from source patches', async () => {
    const componentDir = path.join(tempDir, 'components', 'web-angular');
    const outputDir = path.join(componentDir, 'dist');
    const stalePatchPath = path.join(
      outputDir,
      '@thonnas',
      'web-angular-0.1.0',
      'patches',
      'initial',
      '999-stale.patch',
    );

    // @intent Build a component fixture with generated output that must not be packaged.
    await fs.outputJson(path.join(componentDir, 'thonnas-package.json'), {
      name: '@thonnas/web-angular',
      version: '0.1.0',
      thonnas: { package_type: 'component' },
    });
    await fs.outputFile(path.join(componentDir, 'README.md'), '# Web Angular\n');
    await fs.outputFile(path.join(componentDir, 'src', 'index.ts'), 'export const value = 1;\n');
    await fs.outputFile(path.join(componentDir, 'dist', 'bundle.js'), 'generated\n');
    await fs.outputFile(path.join(componentDir, 'build', 'bundle.js'), 'generated\n');
    await fs.outputFile(path.join(componentDir, 'coverage', 'report.txt'), 'generated\n');
    await fs.outputFile(path.join(componentDir, '.thonnas', 'cache', 'state.json'), '{}\n');
    await fs.outputFile(stalePatchPath, 'stale\n');

    const generator = new PackageGenerator();
    const result = await generator.generateDistArtifacts({
      componentPath: componentDir,
      componentName: 'web-angular',
      packageName: '@thonnas/web-angular',
      version: '0.1.0',
      outputDir,
    });

    await expect(fs.pathExists(stalePatchPath)).resolves.toBe(false);

    const manifest = await fs.readJson(result.manifestPath);
    const patchDir = path.join(result.packageDir, 'patches', 'initial');
    const patchFiles = (await fs.readdir(patchDir)).filter((file) => file.endsWith('.patch')).sort();
    const manifestFiles = manifest.patches.map((patch: any) => patch.file).sort();

    expect(patchFiles).toEqual(manifestFiles);
    expect(manifest.patches.map((patch: any) => patch.target_path)).toEqual(
      expect.arrayContaining(['components/web-angular/src/index.ts']),
    );
    const targetPaths = manifest.patches.map((patch: any) => patch.target_path);
    expect(targetPaths.some((targetPath: string) => targetPath.startsWith('components/web-angular/dist/'))).toBe(
      false,
    );
    expect(targetPaths.some((targetPath: string) => targetPath.startsWith('components/web-angular/build/'))).toBe(
      false,
    );
    expect(targetPaths.some((targetPath: string) => targetPath.startsWith('components/web-angular/coverage/'))).toBe(
      false,
    );
    expect(
      targetPaths.some((targetPath: string) => targetPath.startsWith('components/web-angular/.thonnas/cache/')),
    ).toBe(false);
  });

  it('packs portable thonnas-cicd.json and excludes .github from ordinary components', async () => {
    const componentDir = path.join(tempDir, 'components', 'pkg-ordinary');
    const outputDir = path.join(componentDir, 'dist');
    await fs.outputJson(path.join(componentDir, 'thonnas-package.json'), {
      name: '@thonnas/pkg-ordinary',
      version: '0.1.0',
      thonnas: { package_type: 'component', component_type: 'api' },
    });
    await fs.outputFile(path.join(componentDir, 'README.md'), '# Ordinary\n');
    await fs.outputJson(path.join(componentDir, 'thonnas-cicd.json'), {
      schemaVersion: '1',
      kind: 'package',
      contributes: { test: { unit: { run: 'npm test' } } },
    });
    await fs.outputFile(path.join(componentDir, '.github', 'workflows', 'ci.yml'), 'name: leak\n');
    await fs.outputFile(path.join(componentDir, 'src', 'index.ts'), 'export const n = 1;\n');

    const generator = new PackageGenerator();
    const result = await generator.generateDistArtifacts({
      componentPath: componentDir,
      componentName: 'pkg-ordinary',
      packageName: '@thonnas/pkg-ordinary',
      version: '0.1.0',
      outputDir,
    });

    const manifest = await fs.readJson(result.manifestPath);
    const targetPaths = manifest.patches.map((patch: { target_path: string }) => patch.target_path);
    expect(targetPaths).toEqual(expect.arrayContaining(['components/pkg-ordinary/thonnas-cicd.json']));
    expect(targetPaths.some((p: string) => p.includes('.github'))).toBe(false);
    const packedPkg = await fs.readJson(path.join(result.packageDir, 'thonnas-package.json'));
    expect(JSON.stringify(packedPkg)).not.toMatch(/cicd-github-actions/);
  });

  it('packages declared large text, lockfiles, and copy artifacts for components', async () => {
    const componentDir = path.join(tempDir, 'components', 'api-nest');
    const outputDir = path.join(componentDir, 'dist');
    const lockContent = `{"lockfileVersion":3,"padding":"${'x'.repeat(1024 * 1024 + 1)}"}\n`;
    const largeText = `# Large hand-authored doc\n${'a'.repeat(1024 * 1024 + 1)}\n`;

    // @intent Build component fixture covering package metadata-controlled artifacts.
    await fs.outputJson(path.join(componentDir, 'thonnas-package.json'), {
      name: '@thonnas/api-nest',
      version: '0.1.0',
      thonnas: {
        package_type: 'component',
        lock_files: ['package-lock.json'],
        size_limit_exempt_files: ['docs/large.md'],
        copy_files: ['config/raw.txt'],
      },
    });
    await fs.outputFile(path.join(componentDir, 'README.md'), '# API Nest\n');
    await fs.outputFile(path.join(componentDir, 'src', 'index.ts'), 'export const value = 1;\n');
    await fs.outputFile(path.join(componentDir, 'package-lock.json'), lockContent);
    await fs.outputFile(path.join(componentDir, 'docs', 'large.md'), largeText);
    await fs.outputFile(path.join(componentDir, 'docs', 'too-large.md'), largeText);
    await fs.outputFile(path.join(componentDir, 'config', 'raw.txt'), 'raw text copy\n');
    await fs.outputFile(path.join(componentDir, 'resources', 'image.bin'), Buffer.from([0, 1, 2, 3, 4]));

    const generator = new PackageGenerator();
    const result = await generator.generateDistArtifacts({
      componentPath: componentDir,
      componentName: 'api-nest',
      packageName: '@thonnas/api-nest',
      version: '0.1.0',
      outputDir,
    });

    const manifest = await fs.readJson(result.manifestPath);
    const patchTargets = manifest.patches.map((patch: any) => patch.target_path);
    const copyTargets = manifest.copy_files.map((copyFile: any) => copyFile.target_path);

    expect(patchTargets).toEqual(expect.arrayContaining([
      'components/api-nest/package-lock.json',
      'components/api-nest/docs/large.md',
    ]));
    expect(copyTargets).toEqual(expect.arrayContaining([
      'components/api-nest/config/raw.txt',
      'components/api-nest/resources/image.bin',
    ]));
    expect(manifest.patches.find((patch: any) => patch.target_path.endsWith('/package-lock.json'))).toMatchObject({
      lock_file: true,
      special: 'lock-file',
    });
    expect(result.autoDetectedBinaryFiles).toEqual(['resources/image.bin']);
    expect(result.skippedLargeFiles.map((file) => file.path)).toEqual(['docs/too-large.md']);

    const installRoot = path.join(tempDir, 'install-root');
    const lockPatch = manifest.patches.find((patch: any) => patch.target_path === 'components/api-nest/package-lock.json');
    const lockPatchContent = await fs.readFile(path.join(result.packageDir, 'patches', 'initial', lockPatch.file), 'utf8');
    const applier = new PatchApplier(installRoot);
    const patchResults = await applier.applyPatches(
      [{
        patch_file: lockPatch.file,
        target_path: lockPatch.target_path,
        operation: 'create',
        lock_file: true,
        special: 'lock-file',
      }],
      new Map([[lockPatch.file, lockPatchContent]]),
      'install lockfile',
    );
    expect(patchResults[0].success).toBe(true);
    await expect(fs.readFile(path.join(installRoot, 'components', 'api-nest', 'package-lock.json'), 'utf8')).resolves.toBe(lockContent);

    await fs.outputFile(path.join(installRoot, 'components', 'api-nest', 'config', 'raw.txt'), 'old raw\n');
    const copyResults = await applyCopyArtifacts({
      projectRoot: installRoot,
      packageRoot: result.packageDir,
      copyFiles: manifest.copy_files,
    });
    expect(copyResults.every((copyResult) => copyResult.success)).toBe(true);
    await expect(fs.readFile(path.join(installRoot, 'components', 'api-nest', 'config', 'raw.txt'), 'utf8')).resolves.toBe('raw text copy\n');
    await expect(fs.readFile(path.join(installRoot, 'components', 'api-nest', 'resources', 'image.bin'))).resolves.toEqual(Buffer.from([0, 1, 2, 3, 4]));
  });

  it('does not package common lockfiles unless explicitly declared', async () => {
    const componentDir = path.join(tempDir, 'components', 'api-nest');
    await fs.outputJson(path.join(componentDir, 'thonnas-package.json'), {
      name: '@thonnas/api-nest',
      version: '0.1.0',
      thonnas: { package_type: 'component' },
    });
    await fs.outputFile(path.join(componentDir, 'README.md'), '# API Nest\n');
    await fs.outputFile(path.join(componentDir, 'package-lock.json'), '{"lockfileVersion":3}\n');

    const generator = new PackageGenerator();
    const result = await generator.generateDistArtifacts({
      componentPath: componentDir,
      componentName: 'api-nest',
      packageName: '@thonnas/api-nest',
      version: '0.1.0',
      outputDir: path.join(componentDir, 'dist'),
    });
    const manifest = await fs.readJson(result.manifestPath);

    expect(manifest.patches.map((patch: any) => patch.target_path)).not.toContain('components/api-nest/package-lock.json');
    expect(manifest.copy_files.map((copyFile: any) => copyFile.target_path)).not.toContain('components/api-nest/package-lock.json');
  });

  it('rejects configured artifact paths that escape the package root', async () => {
    const componentDir = path.join(tempDir, 'components', 'api-nest');
    await fs.outputJson(path.join(componentDir, 'thonnas-package.json'), {
      name: '@thonnas/api-nest',
      version: '0.1.0',
      thonnas: {
        package_type: 'component',
        copy_files: ['../secret.bin'],
      },
    });
    await fs.outputFile(path.join(componentDir, 'README.md'), '# API Nest\n');

    const generator = new PackageGenerator();
    await expect(generator.generateDistArtifacts({
      componentPath: componentDir,
      componentName: 'api-nest',
      packageName: '@thonnas/api-nest',
      version: '0.1.0',
      outputDir: path.join(componentDir, 'dist'),
    })).rejects.toThrow(/cannot escape the package root/);
  });

  it('cleans module dist output before writing patches', async () => {
    const outputDir = path.join(tempDir, 'dist');
    const stalePatchPath = path.join(
      outputDir,
      '@thonnas',
      'tm-user-0.1.0',
      'patches',
      'initial',
      '999-stale.patch',
    );
    await fs.outputFile(stalePatchPath, 'stale\n');

    const generator = new ModulePackageGenerator();
    const result = await generator.generateDistArtifacts({
      moduleName: 'tm-user',
      modulePackageName: '@thonnas/tm-user',
      moduleVersion: '0.1.0',
      components: [],
      useAiExtractor: false,
      outputDir,
    });

    await expect(fs.pathExists(stalePatchPath)).resolves.toBe(false);
    await expect(fs.pathExists(path.join(result.packageDir, 'patches', 'manifest.json'))).resolves.toBe(true);
  });

  it('generates module package patches with project-root-relative component targets', async () => {
    const outputDir = path.join(tempDir, 'dist');
    const components = [
      {
        componentKey: 'api-nest',
        moduleFile: 'src/modules/tm-user/user.module.ts',
        wiringFile: 'src/app.module.ts',
      },
      {
        componentKey: 'web-angular',
        moduleFile: 'src/app/modules/tm-user/user.routes.ts',
        wiringFile: 'src/app/bootstrap/installed-modules.ts',
      },
      {
        componentKey: 'dbt-mongo',
        moduleFile: 'modules/tm-user/schema.yml',
      },
      {
        componentKey: 'mobile-flutter',
        moduleFile: 'lib/modules/tm-user/user.dart',
        wiringFiles: ['lib/main_beta.dart', 'lib/main_prod.dart'],
      },
    ];

    const generatorInputs: any[] = [];
    const wiringPatches = new Map<string, { targetPath: string; patchContent: string }>();

    for (const component of components) {
      const componentPath = path.join(tempDir, 'components', component.componentKey);
      const modulePath = path.join(componentPath, path.dirname(component.moduleFile));
      await fs.outputFile(path.join(componentPath, component.moduleFile), `${component.componentKey} module\n`);
      await fs.outputJson(path.join(componentPath, 'thonnas-package.json'), {
        name: `@thonnas/${component.componentKey}`,
        version: '1.0.0',
        thonnas: { package_type: 'component', component_type: component.componentKey },
      });

      generatorInputs.push({
        componentKey: component.componentKey,
        componentPath,
        modulePath,
        thonnasPackage: {
          name: `@thonnas/${component.componentKey}`,
          version: '1.0.0',
          thonnas: { package_type: 'component', component_type: component.componentKey },
        },
      });

      for (const wiringFile of [component.wiringFile, ...(component.wiringFiles ?? [])].filter(Boolean) as string[]) {
        const windowsHeaderPath = wiringFile.replace(/\//g, '\\');
        wiringPatches.set(`${component.componentKey}:${wiringFile}`, {
          targetPath: wiringFile,
          patchContent: `diff --git a/${windowsHeaderPath} b/${windowsHeaderPath}\r\n--- a/${windowsHeaderPath}\r\n+++ b/${windowsHeaderPath}\r\n@@ -1 +1 @@\r\n-old\r\n+new\r\n`,
        });
      }
    }

    wiringPatches.set('mobile-flutter:test/modules/tm-user/profile_page_test.dart', {
      targetPath: 'test/modules/tm-user/profile_page_test.dart',
      patchContent: '--- /dev/null\r\n+++ b/test\\modules\\tm-user\\profile_page_test.dart\r\n@@ -0,0 +1,1 @@\r\n+void main() {}\r\n',
    });

    const generator = new ModulePackageGenerator();
    const result = await generator.generateDistArtifacts({
      moduleName: 'tm-user',
      modulePackageName: '@thonnas/tm-user',
      moduleVersion: '0.1.0',
      components: generatorInputs,
      useAiExtractor: false,
      outputDir,
      wiringPatches,
    });

    const manifest = await fs.readJson(path.join(result.packageDir, 'patches', 'manifest.json'));
    const targetPaths = manifest.patches.map((patch: any) => patch.target_path);

    expect(targetPaths).toEqual(expect.arrayContaining([
      'components/api-nest/src/modules/tm-user/user.module.ts',
      'components/web-angular/src/app/modules/tm-user/user.routes.ts',
      'components/dbt-mongo/modules/tm-user/schema.yml',
      'components/mobile-flutter/lib/modules/tm-user/user.dart',
      'components/api-nest/src/app.module.ts',
      'components/web-angular/src/app/bootstrap/installed-modules.ts',
      'components/mobile-flutter/lib/main_beta.dart',
      'components/mobile-flutter/lib/main_prod.dart',
      'components/mobile-flutter/test/modules/tm-user/profile_page_test.dart',
    ]));
    expect(targetPaths.some((targetPath: string) => targetPath.startsWith('src/'))).toBe(false);
    expect(targetPaths.some((targetPath: string) => targetPath.startsWith('lib/'))).toBe(false);

    const apiWiring = manifest.patches.find((patch: any) =>
      patch.target_path === 'components/api-nest/src/app.module.ts'
    );
    const apiPatch = await fs.readFile(path.join(result.packageDir, 'patches', apiWiring.file), 'utf8');
    expect(apiPatch).toContain('diff --git a/components/api-nest/src/app.module.ts b/components/api-nest/src/app.module.ts');

    const moduleFilePatch = manifest.patches.find((patch: any) =>
      patch.target_path === 'components/web-angular/src/app/modules/tm-user/user.routes.ts'
    );
    const createPatch = await fs.readFile(path.join(result.packageDir, 'patches', moduleFilePatch.file), 'utf8');
    expect(createPatch).toContain('+++ b/components/web-angular/src/app/modules/tm-user/user.routes.ts');

    const mobileTestPatch = manifest.patches.find((patch: any) =>
      patch.target_path === 'components/mobile-flutter/test/modules/tm-user/profile_page_test.dart'
    );
    expect(mobileTestPatch).toMatchObject({
      operation: 'create',
      component: 'mobile-flutter',
    });
    expect(mobileTestPatch.special).toBeUndefined();

    for (const manifestPatch of manifest.patches) {
      const patchContent = await fs.readFile(path.join(result.packageDir, 'patches', manifestPatch.file), 'utf8');
      const headerPaths = extractPatchHeaderPaths(patchContent);
      expect(headerPaths.length).toBeGreaterThan(0);
      expect(headerPaths).toEqual(
        headerPaths.map(() => manifestPatch.target_path),
      );
      expect(patchContent).not.toMatch(/(?:^|\s)[ab]\/(?:src|lib)\\/m);
    }
  });

  it('packages module copy artifacts relative to the module thonnas-package.json', async () => {
    const outputDir = path.join(tempDir, 'dist');
    const componentPath = path.join(tempDir, 'components', 'api-nest');
    const modulePath = path.join(componentPath, 'src', 'modules', 'tm-metrics');

    // @intent Build module fixture with explicit text copy and auto-detected binary resource.
    await fs.outputJson(path.join(tempDir, 'thonnas-package.json'), {
      name: '@thonnas/tm-metrics',
      version: '0.1.0',
      thonnas: {
        package_type: 'module',
        copy_files: ['root-resource.txt'],
      },
    });
    await fs.outputFile(path.join(tempDir, 'root-resource.txt'), 'root copy\n');
    await fs.outputJson(path.join(componentPath, 'thonnas-package.json'), {
      name: '@thonnas/api-nest',
      version: '1.0.0',
      thonnas: { package_type: 'component', component_type: 'api-nest' },
    });
    await fs.outputJson(path.join(modulePath, 'thonnas-package.json'), {
      name: '@thonnas/tm-metrics',
      version: '0.1.0',
      thonnas: {
        package_type: 'module',
        copy_files: ['fixtures/raw.txt'],
      },
    });
    await fs.outputFile(path.join(modulePath, 'index.ts'), 'export const metrics = true;\n');
    await fs.outputFile(path.join(modulePath, 'fixtures', 'raw.txt'), 'raw module copy\n');
    await fs.outputFile(path.join(modulePath, 'resources', 'collector.bin'), Buffer.from([0, 9, 8, 7]));

    const generator = new ModulePackageGenerator();
    const result = await generator.generateDistArtifacts({
      moduleName: 'tm-metrics',
      modulePackageName: '@thonnas/tm-metrics',
      moduleVersion: '0.1.0',
      components: [{
        componentKey: 'api-nest',
        componentPath,
        modulePath,
        thonnasPackage: {
          name: '@thonnas/api-nest',
          version: '1.0.0',
          thonnas: { package_type: 'component', component_type: 'api-nest' },
        },
      }],
      useAiExtractor: false,
      projectRoot: tempDir,
      outputDir,
    });

    const manifest = await fs.readJson(path.join(result.packageDir, 'patches', 'manifest.json'));
    expect(manifest.patches.map((patch: any) => patch.target_path)).toContain(
      'components/api-nest/src/modules/tm-metrics/index.ts',
    );
    expect(manifest.copy_files.map((copyFile: any) => copyFile.target_path)).toEqual(expect.arrayContaining([
      'root-resource.txt',
      'components/api-nest/src/modules/tm-metrics/fixtures/raw.txt',
      'components/api-nest/src/modules/tm-metrics/resources/collector.bin',
    ]));
    expect(manifest.auto_detected_binary_files).toEqual(['src/modules/tm-metrics/resources/collector.bin']);
    expect(result.copyCount).toBe(3);
  });

  it('ships only thonnas-package.module.json dependencies, never unioning nested manifests', async () => {
    const outputDir = path.join(tempDir, 'dist');
    const componentKeys = ['api-nest', 'dbt-mongo', 'mobile-flutter', 'web-angular'];
    const generatorInputs: any[] = [];

    for (const componentKey of componentKeys) {
      const componentPath = path.join(tempDir, 'components', componentKey);
      const modulePath = path.join(componentPath, 'src', 'modules', 'tm-user');
      await fs.outputFile(path.join(modulePath, 'index.ts'), `${componentKey} module\n`);
      await fs.outputJson(path.join(componentPath, 'thonnas-package.json'), {
        name: `@thonnas/${componentKey}`,
        version: '0.1.0',
        thonnas: { package_type: 'component', component_type: componentKey },
      });
      // @intent Each target's nested manifest declares its own host-specific dependency.
      // None of these may leak into the shipped top-level manifest -- only
      // thonnas-package.module.json's dependencies may.
      await fs.outputJson(path.join(modulePath, 'thonnas-package.json'), {
        name: '@thonnas/tm-user',
        version: '0.1.0',
        thonnas: { package_type: 'module' },
        dependencies: { [`@thonnas/${componentKey}-only-dep`]: '^0.1.0' },
      });
      generatorInputs.push({
        componentKey,
        componentPath,
        modulePath,
        thonnasPackage: {
          name: `@thonnas/${componentKey}`,
          version: '0.1.0',
          thonnas: { package_type: 'component', component_type: componentKey },
        },
      });
    }

    const generator = new ModulePackageGenerator();
    const result = await generator.generateDistArtifacts({
      moduleName: 'tm-user',
      modulePackageName: '@thonnas/tm-user',
      moduleVersion: '0.1.0',
      components: generatorInputs,
      useAiExtractor: false,
      outputDir,
      rootModuleManifest: { dependencies: { '@thonnas/sdk-thonnas': '^0.1.0' } },
    });

    const thonnasPackage = await fs.readJson(path.join(result.packageDir, 'thonnas-package.json'));
    expect(thonnasPackage.dependencies).toEqual({
      '@thonnas/sdk-thonnas': '^0.1.0',
    });
    expect(thonnasPackage.optionalDependencies).toBeUndefined();

    const componentManifests = await fs.readJson(path.join(result.packageDir, 'component-manifests.json'));
    for (const componentKey of componentKeys) {
      expect(componentManifests[componentKey].dependencies).toEqual({
        [`@thonnas/${componentKey}-only-dep`]: '^0.1.0',
      });
    }
  });

  it('preserves per-host nested dependencies only in component-manifests.json, never in the shipped manifest (tm-user-count regression)', async () => {
    const outputDir = path.join(tempDir, 'dist');
    const generatorInputs: Array<{
      componentKey: string;
      componentPath: string;
      modulePath: string;
      thonnasPackage: Record<string, unknown>;
    }> = [];

    for (const componentKey of ['api-go', 'web-angular', 'mobile-flutter']) {
      const componentPath = path.join(tempDir, 'components', componentKey);
      const modulePath = path.join(componentPath, 'src', 'modules', 'tm-user-count');
      await fs.outputFile(path.join(modulePath, 'index.ts'), `${componentKey} module\n`);
      await fs.outputJson(path.join(componentPath, 'thonnas-package.json'), {
        name: `@thonnas/${componentKey}`,
        version: '0.1.0',
        thonnas: { package_type: 'component', component_type: componentKey },
      });
      // @intent api-go's own nested manifest declares its real cross-cutting needs, including
      // mobile-flutter as a (bug-reproducing) self-reference by another host. None of this may
      // leak into the shipped top-level manifest any more -- only into component-manifests.json,
      // keyed by host, consulted at install time only for a selected host.
      await fs.outputJson(path.join(modulePath, 'thonnas-package.json'), {
        name: '@thonnas/tm-user-count',
        version: '0.1.0',
        thonnas: { package_type: 'module' },
        ...(componentKey === 'api-go'
          ? {
              dependencies: {
                '@thonnas/queue-mqtt': '^0.1.0',
                '@thonnas/cache-redis': '^0.1.0',
                '@thonnas/worker-manager-temporal': '^0.1.0',
                '@thonnas/tm-worker-temporal': '^0.1.0',
                '@thonnas/tm-mqtt': '^0.1.0',
                '@thonnas/tm-cache-redis': '^0.1.0',
              },
            }
          : {}),
        ...(componentKey === 'mobile-flutter'
          ? { dependencies: { '@thonnas/mobile-flutter': '0.1.0' } }
          : {}),
      });
      generatorInputs.push({
        componentKey,
        componentPath,
        modulePath,
        thonnasPackage: {
          name: `@thonnas/${componentKey}`,
          version: '0.1.0',
          thonnas: { package_type: 'component', component_type: componentKey },
        },
      });
    }

    const generator = new ModulePackageGenerator();
    const result = await generator.generateDistArtifacts({
      moduleName: 'tm-user-count',
      modulePackageName: '@thonnas/tm-user-count',
      moduleVersion: '0.1.0',
      components: generatorInputs,
      useAiExtractor: false,
      outputDir,
      rootModuleManifest: {},
    });

    // @intent The exact regression this change fixes: installing into only api-go must never
    // drag in mobile-flutter's self-declared dependency via the shipped top-level manifest.
    const thonnasPackage = await fs.readJson(path.join(result.packageDir, 'thonnas-package.json'));
    expect(thonnasPackage.dependencies).toBeUndefined();

    const componentManifests = await fs.readJson(path.join(result.packageDir, 'component-manifests.json'));
    expect(componentManifests['api-go'].dependencies).toEqual({
      '@thonnas/queue-mqtt': '^0.1.0',
      '@thonnas/cache-redis': '^0.1.0',
      '@thonnas/worker-manager-temporal': '^0.1.0',
      '@thonnas/tm-worker-temporal': '^0.1.0',
      '@thonnas/tm-mqtt': '^0.1.0',
      '@thonnas/tm-cache-redis': '^0.1.0',
    });
    expect(componentManifests['mobile-flutter'].dependencies).toEqual({
      '@thonnas/mobile-flutter': '0.1.0',
    });
    expect(componentManifests['web-angular'].dependencies).toEqual({});
  });

  it('never ships a dependency that only the module repo root thonnas-package.json declares', async () => {
    const outputDir = path.join(tempDir, 'dist');
    const componentPath = path.join(tempDir, 'components', 'api-go');
    const modulePath = path.join(componentPath, 'internal', 'modules', 'tm-isolation');
    await fs.outputFile(path.join(modulePath, 'module.go'), 'package tmisolation\n');
    await fs.outputJson(path.join(componentPath, 'thonnas-package.json'), {
      name: '@thonnas/api-go',
      version: '0.1.0',
      thonnas: { package_type: 'component', component_type: 'api' },
    });
    // @intent The nested manifest declares a real per-host runtime need (queue-mqtt). It
    // belongs only in component-manifests.json now, never the shipped top-level manifest.
    await fs.outputJson(path.join(modulePath, 'thonnas-package.json'), {
      name: '@thonnas/tm-isolation',
      version: '0.1.0',
      thonnas: { package_type: 'module' },
      dependencies: { '@thonnas/queue-mqtt': '^0.1.0' },
    });
    // @intent The module repo's OWN root thonnas-package.json (dev/CI tooling manifest) --
    // never read by generateDistArtifacts, written to disk to prove its presence has no
    // bearing on the shipped output.
    await fs.outputJson(path.join(tempDir, 'thonnas-package.json'), {
      name: '@thonnas/tm-isolation',
      version: '0.1.0',
      dependencies: {
        '@thonnas/cicd-github-actions': '^0.3.0-beta.4',
        '@thonnas/sdk-thonnas': '^0.1.0',
      },
      thonnas: { package_type: 'project' },
    });

    const generator = new ModulePackageGenerator();
    const result = await generator.generateDistArtifacts({
      moduleName: 'tm-isolation',
      modulePackageName: '@thonnas/tm-isolation',
      moduleVersion: '0.1.0',
      components: [
        {
          componentKey: 'api-go',
          componentPath,
          modulePath,
          thonnasPackage: {
            name: '@thonnas/api-go',
            version: '0.1.0',
            thonnas: { package_type: 'component', component_type: 'api' },
          },
        },
      ],
      useAiExtractor: false,
      outputDir,
      rootModuleManifest: { dependencies: { '@thonnas/sdk-thonnas-universal': '^0.1.0' } },
    });

    const thonnasPackage = await fs.readJson(path.join(result.packageDir, 'thonnas-package.json'));
    expect(thonnasPackage.dependencies).toEqual({ '@thonnas/sdk-thonnas-universal': '^0.1.0' });
    expect(thonnasPackage.dependencies).not.toHaveProperty('@thonnas/cicd-github-actions');
    expect(thonnasPackage.dependencies).not.toHaveProperty('@thonnas/sdk-thonnas');
    expect(thonnasPackage.dependencies).not.toHaveProperty('@thonnas/queue-mqtt');
    expect(thonnasPackage.optionalDependencies).toBeUndefined();

    const componentManifests = await fs.readJson(path.join(result.packageDir, 'component-manifests.json'));
    expect(componentManifests['api-go'].dependencies).toEqual({ '@thonnas/queue-mqtt': '^0.1.0' });
  });

  it('ships requires_strategies from rootModuleManifest under thonnas.requires_strategies', async () => {
    const outputDir = path.join(tempDir, 'dist');
    const componentPath = path.join(tempDir, 'components', 'api-go');
    const modulePath = path.join(componentPath, 'internal', 'modules', 'tm-strategy-demo');
    await fs.outputFile(path.join(modulePath, 'module.go'), 'package tmstrategydemo\n');
    await fs.outputJson(path.join(componentPath, 'thonnas-package.json'), {
      name: '@thonnas/api-go',
      version: '0.1.0',
      thonnas: { package_type: 'component', component_type: 'api' },
    });
    await fs.outputJson(path.join(modulePath, 'thonnas-package.json'), {
      name: '@thonnas/tm-strategy-demo',
      version: '0.1.0',
      thonnas: { package_type: 'module' },
    });

    const generator = new ModulePackageGenerator();
    const result = await generator.generateDistArtifacts({
      moduleName: 'tm-strategy-demo',
      modulePackageName: '@thonnas/tm-strategy-demo',
      moduleVersion: '0.1.0',
      components: [
        {
          componentKey: 'api-go',
          componentPath,
          modulePath,
          thonnasPackage: {
            name: '@thonnas/api-go',
            version: '0.1.0',
            thonnas: { package_type: 'component', component_type: 'api' },
          },
        },
      ],
      useAiExtractor: false,
      outputDir,
      rootModuleManifest: { requires_strategies: ['auth.jwt'] },
    });

    const thonnasPackage = await fs.readJson(path.join(result.packageDir, 'thonnas-package.json'));
    expect(thonnasPackage.thonnas.requires_strategies).toEqual(['auth.jwt']);
  });

  it('ships a module with only universal dependencies and no host-specific deps unchanged', async () => {
    const outputDir = path.join(tempDir, 'dist');
    const componentPath = path.join(tempDir, 'components', 'api-go');
    const modulePath = path.join(componentPath, 'internal', 'modules', 'tm-universal-only');
    await fs.outputFile(path.join(modulePath, 'module.go'), 'package tmuniversalonly\n');
    await fs.outputJson(path.join(componentPath, 'thonnas-package.json'), {
      name: '@thonnas/api-go',
      version: '0.1.0',
      thonnas: { package_type: 'component', component_type: 'api' },
    });
    await fs.outputJson(path.join(modulePath, 'thonnas-package.json'), {
      name: '@thonnas/tm-universal-only',
      version: '0.1.0',
      thonnas: { package_type: 'module' },
    });

    const generator = new ModulePackageGenerator();
    const result = await generator.generateDistArtifacts({
      moduleName: 'tm-universal-only',
      modulePackageName: '@thonnas/tm-universal-only',
      moduleVersion: '0.1.0',
      components: [
        {
          componentKey: 'api-go',
          componentPath,
          modulePath,
          thonnasPackage: {
            name: '@thonnas/api-go',
            version: '0.1.0',
            thonnas: { package_type: 'component', component_type: 'api' },
          },
        },
      ],
      useAiExtractor: false,
      outputDir,
      rootModuleManifest: { dependencies: { '@thonnas/sdk-thonnas': '^0.1.0' } },
    });

    const thonnasPackage = await fs.readJson(path.join(result.packageDir, 'thonnas-package.json'));
    expect(thonnasPackage.dependencies).toEqual({ '@thonnas/sdk-thonnas': '^0.1.0' });

    const componentManifests = await fs.readJson(path.join(result.packageDir, 'component-manifests.json'));
    expect(componentManifests['api-go'].dependencies).toEqual({});
  });

  it('writes component-manifests.json at the package root and never lists it as a patch', async () => {
    const outputDir = path.join(tempDir, 'dist');
    const componentPath = path.join(tempDir, 'components', 'api-go');
    const modulePath = path.join(componentPath, 'internal', 'modules', 'tm-index-check');
    await fs.outputFile(path.join(modulePath, 'module.go'), 'package tmindexcheck\n');
    await fs.outputJson(path.join(componentPath, 'thonnas-package.json'), {
      name: '@thonnas/api-go',
      version: '0.1.0',
      thonnas: { package_type: 'component', component_type: 'api' },
    });
    await fs.outputJson(path.join(modulePath, 'thonnas-package.json'), {
      name: '@thonnas/tm-index-check',
      version: '0.1.0',
      thonnas: { package_type: 'module' },
      dependencies: { '@thonnas/queue-mqtt': '^0.1.0' },
    });

    const generator = new ModulePackageGenerator();
    const result = await generator.generateDistArtifacts({
      moduleName: 'tm-index-check',
      modulePackageName: '@thonnas/tm-index-check',
      moduleVersion: '0.1.0',
      components: [
        {
          componentKey: 'api-go',
          componentPath,
          modulePath,
          thonnasPackage: {
            name: '@thonnas/api-go',
            version: '0.1.0',
            thonnas: { package_type: 'component', component_type: 'api' },
          },
        },
      ],
      useAiExtractor: false,
      outputDir,
      rootModuleManifest: {},
    });

    const indexPath = path.join(result.packageDir, 'component-manifests.json');
    await expect(fs.pathExists(indexPath)).resolves.toBe(true);
    const index = await fs.readJson(indexPath);
    expect(index).toEqual({ 'api-go': { dependencies: { '@thonnas/queue-mqtt': '^0.1.0' } } });

    const manifest = await fs.readJson(path.join(result.packageDir, 'patches', 'manifest.json'));
    const allPatchTargets = [
      ...manifest.patches.map((patch: any) => patch.target_path),
      ...(manifest.copy_files ?? []).map((copyFile: any) => copyFile.target_path),
    ];
    expect(allPatchTargets.every((target: string) => !target.endsWith('component-manifests.json'))).toBe(true);
  });

  it('never writes a nested target\'s dependencies back into the module repo root manifest', async () => {
    const outputDir = path.join(tempDir, 'dist');
    const componentPath = path.join(tempDir, 'components', 'api-go');
    const modulePath = path.join(componentPath, 'internal', 'modules', 'tm-isolation-reverse');
    await fs.outputFile(path.join(modulePath, 'module.go'), 'package tmisolationreverse\n');
    await fs.outputJson(path.join(componentPath, 'thonnas-package.json'), {
      name: '@thonnas/api-go',
      version: '0.1.0',
      thonnas: { package_type: 'component', component_type: 'api' },
    });
    await fs.outputJson(path.join(modulePath, 'thonnas-package.json'), {
      name: '@thonnas/tm-isolation-reverse',
      version: '0.1.0',
      thonnas: { package_type: 'module' },
      dependencies: { '@thonnas/queue-mqtt': '^0.1.0' },
    });
    const rootManifestPath = path.join(tempDir, 'thonnas-package.json');
    const rootManifestBefore = {
      name: '@thonnas/tm-isolation-reverse',
      version: '0.1.0',
      dependencies: { '@thonnas/cicd-github-actions': '^0.3.0-beta.4' },
      thonnas: { package_type: 'project' },
    };
    await fs.outputJson(rootManifestPath, rootManifestBefore);

    const generator = new ModulePackageGenerator();
    await generator.generateDistArtifacts({
      moduleName: 'tm-isolation-reverse',
      modulePackageName: '@thonnas/tm-isolation-reverse',
      moduleVersion: '0.1.0',
      components: [
        {
          componentKey: 'api-go',
          componentPath,
          modulePath,
          thonnasPackage: {
            name: '@thonnas/api-go',
            version: '0.1.0',
            thonnas: { package_type: 'component', component_type: 'api' },
          },
        },
      ],
      useAiExtractor: false,
      outputDir,
    });

    const rootManifestAfter = await fs.readJson(rootManifestPath);
    expect(rootManifestAfter).toEqual(rootManifestBefore);
    expect(rootManifestAfter.dependencies).not.toHaveProperty('@thonnas/queue-mqtt');
  });

  it('emits both patches/initial create-all and patches/update diffs for a component --prev-version build', async () => {
    const componentDir = path.join(tempDir, 'components', 'api-nest');
    const prevDir = path.join(tempDir, 'api-nest-prev');
    const outputDir = path.join(componentDir, 'dist');

    await fs.outputJson(path.join(prevDir, 'thonnas-package.json'), {
      name: '@thonnas/api-nest',
      version: '1.0.0',
      thonnas: { package_type: 'component' },
    });
    await fs.outputFile(path.join(prevDir, 'src', 'index.ts'), 'export const value = 1;\n');
    await fs.outputFile(path.join(prevDir, 'src', 'gone.ts'), 'export const gone = true;\n');

    await fs.outputJson(path.join(componentDir, 'thonnas-package.json'), {
      name: '@thonnas/api-nest',
      version: '1.1.0',
      thonnas: { package_type: 'component' },
    });
    await fs.outputFile(path.join(componentDir, 'README.md'), '# API\n');
    await fs.outputFile(path.join(componentDir, 'src', 'index.ts'), 'export const value = 2;\n');
    await fs.outputFile(path.join(componentDir, 'src', 'new.ts'), 'export const added = true;\n');

    const generator = new PackageGenerator();
    const result = await generator.generateDistArtifacts({
      componentPath: componentDir,
      componentName: 'api-nest',
      packageName: '@thonnas/api-nest',
      version: '1.1.0',
      outputDir,
      prevVersionPath: prevDir,
      fromVersion: '1.0.0',
    });

    const manifest = await fs.readJson(result.manifestPath);
    expect(manifest.from_version).toBe('1.0.0');
    expect(manifest.patches.some((patch: any) => patch.operation === 'create')).toBe(true);
    expect(manifest.update_patches.length).toBeGreaterThan(0);
    expect(manifest.update_patches.map((patch: any) => patch.operation).sort()).toEqual(
      expect.arrayContaining(['create', 'delete', 'modify']),
    );
    await expect(fs.pathExists(path.join(result.packageDir, 'patches', 'initial'))).resolves.toBe(true);
    await expect(fs.pathExists(path.join(result.packageDir, 'patches', 'update'))).resolves.toBe(true);
    expect(result.updatePatchCount).toBe(manifest.update_patches.length);
  });

  it('emits initial create-all plus update diffs for a module --prev-version package', async () => {
    const outputDir = path.join(tempDir, 'dist');
    const componentPath = path.join(tempDir, 'components', 'api-nest');
    const modulePath = path.join(componentPath, 'src', 'modules', 'tm-health');
    await fs.outputJson(path.join(componentPath, 'thonnas-package.json'), {
      name: '@thonnas/api-nest',
      version: '1.0.0',
      thonnas: { package_type: 'component', component_type: 'api' },
    });
    await fs.outputFile(path.join(modulePath, 'index.ts'), 'export const health = 2;\n');
    await fs.outputFile(path.join(modulePath, 'new.ts'), 'export const added = true;\n');

    const updateModuleOwnedPatches = new Map([
      ['api-nest', [
        {
          targetPath: 'src/modules/tm-health/index.ts',
          patchContent: '--- a/src/modules/tm-health/index.ts\n+++ b/src/modules/tm-health/index.ts\n@@ -1 +1 @@\n-export const health = 1;\n+export const health = 2;\n',
          operation: 'diff' as const,
        },
        {
          targetPath: 'src/modules/tm-health/new.ts',
          patchContent: '--- /dev/null\n+++ b/src/modules/tm-health/new.ts\n@@ -0,0 +1,1 @@\n+export const added = true;\n',
          operation: 'add' as const,
        },
      ]],
    ]);

    const generator = new ModulePackageGenerator();
    const result = await generator.generateDistArtifacts({
      moduleName: 'tm-health',
      modulePackageName: '@thonnas/tm-health',
      moduleVersion: '0.2.0',
      components: [{
        componentKey: 'api-nest',
        componentPath,
        modulePath,
        thonnasPackage: {
          name: '@thonnas/api-nest',
          version: '1.0.0',
          thonnas: { package_type: 'component', component_type: 'api' },
        },
      }],
      useAiExtractor: false,
      outputDir,
      updateModuleOwnedPatches,
      fromVersion: '0.1.0',
    });

    const manifest = await fs.readJson(path.join(result.packageDir, 'patches', 'manifest.json'));
    expect(manifest.from_version).toBe('0.1.0');
    expect(manifest.patches.every((patch: any) => String(patch.file).startsWith('initial/'))).toBe(true);
    expect(manifest.patches.some((patch: any) => patch.operation === 'create')).toBe(true);
    expect(manifest.update_patches.length).toBe(2);
    expect(manifest.update_patches.every((patch: any) => String(patch.file).startsWith('update/'))).toBe(true);
    await expect(fs.pathExists(path.join(result.packageDir, 'patches', 'update'))).resolves.toBe(true);
    expect(result.updatePatchCount).toBe(2);
  });
});

describe('no default package scope (AC-4.6)', () => {
  it('a component build without a scoped name stops instead of inventing @thonnas/<name>', async () => {
    await expect(
      new PackageGenerator().generateDistArtifacts({ componentPath: os.tmpdir(), componentName: 'api-nest', version: '0.1.0', outputDir: os.tmpdir() } as any)
    ).rejects.toThrow(/no scoped package name/);
  });
  it('a module build without a scoped name stops too', async () => {
    await expect(
      new ModulePackageGenerator().generateDistArtifacts({ moduleName: 'tm-x', moduleVersion: '0.1.0', components: [], useAiExtractor: false, outputDir: os.tmpdir(), wiringPatches: [] } as any)
    ).rejects.toThrow(/no scoped package name/);
  });
});


function extractPatchHeaderPaths(patchContent: string): string[] {
  const paths: string[] = [];
  for (const line of patchContent.split(/\r?\n/)) {
    const diffMatch = line.match(/^diff --git a\/(.+) b\/(.+)$/);
    if (diffMatch) {
      paths.push(diffMatch[1], diffMatch[2]);
      continue;
    }

    const fileHeaderMatch = line.match(/^(---|\+\+\+)\s+([ab]\/)?(.+)$/);
    if (!fileHeaderMatch) continue;
    const headerPath = fileHeaderMatch[3];
    if (headerPath === '/dev/null' || headerPath.startsWith('/dev/null')) continue;
    paths.push(headerPath);
  }
  return paths;
}

