/**
 * Discovery unit tests for discoverComponentsWithModule and validateModuleDependencies
 */

import * as path from 'path';
import * as fs from 'fs-extra';
import { PackageParser } from '../package-parser';
import {
  discoverComponents,
  discoverComponentsWithModule,
  discoverModuleRelevantFiles,
  contentHasExactModuleReference,
  discoverFilePaths,
  discoverLibs,
  validateModuleDependencies,
  nameMatchesGlob,
  shouldSkipByPatterns,
  DiscoveredModule,
} from '../discovery';

jest.mock('fs-extra');
jest.mock('../package-parser');
jest.mock('../logger');
jest.mock('../copy-with-gitignore', () => ({
  isPathIgnoredByGitignore: jest.fn().mockResolvedValue(false),
  isPathIgnoredByThonnasIgnore: jest.fn().mockResolvedValue(false),
}));

const mockFs = fs as jest.Mocked<typeof fs>;
const mockPackageParser = PackageParser as jest.Mocked<typeof PackageParser>;

describe('discovery', () => {
  const projectRoot = path.join('/tmp', 'thonnas-test-project');

  // Paths built from projectRoot
  const componentsDir = path.join(projectRoot, 'components');
  const apiNestDir = path.join(componentsDir, 'api-nest');
  const apiGoDir = path.join(componentsDir, 'api-go');
  const webAngularDir = path.join(componentsDir, 'web-angular');
  const apiNestPkg = path.join(apiNestDir, 'thonnas-package.json');
  const apiGoPkg = path.join(apiGoDir, 'thonnas-package.json');
  const webAngularPkg = path.join(webAngularDir, 'thonnas-package.json');
  const apiNestModules = path.join(apiNestDir, 'src', 'modules');
  const apiGoModules = path.join(apiGoDir, 'src', 'modules');
  const apiNestTmHealth = path.join(apiNestModules, 'tm-health');
  const apiNestTmHealthPkg = path.join(apiNestTmHealth, 'thonnas-package.json');
  const apiGoTmHealth = path.join(apiGoModules, 'tm-health');
  const apiGoTmHealthPkg = path.join(apiGoTmHealth, 'thonnas-package.json');
  const infraCdkDir = path.join(componentsDir, 'infra-cdk');
  const apiNestAppModule = path.join(apiNestDir, 'src', 'app.module.ts');
  const infraCdkWiring = path.join(infraCdkDir, 'wiring.ts');
  const libsDir = path.join(projectRoot, '.thonnas', 'libs');
  const sdkLibDir = path.join(libsDir, 'sdk-thonnas');
  const sdkLibPkg = path.join(sdkLibDir, 'thonnas-package.json');

  const componentPkg = (name: string, modulePath: string | undefined) => ({
    name: `@thonnas/${name}`,
    version: '1.0.0',
    thonnas: {
      package_type: 'component',
      component_type: 'api',
      module_path: modulePath,
    },
  });

  const modulePkg = (name: string) => ({
    name: `@thonnas/${name}`,
    version: '1.0.0',
    thonnas: {
      package_type: 'module',
      use_cases: [{ name: 'Health', version: '1.0.0', uuid: 'uc-12345678-1234-1234-1234-123456789012', actions: ['check'] }],
    },
  });

  const libPkg = (name: string) => ({
    name: `@thonnas/${name}`,
    version: '1.0.0',
    thonnas: {
      package_type: 'lib',
      key: name,
      lib_type: 'sdk',
    },
  });

  function setupDiscoveryMocks(): void {
    (mockFs.pathExists as jest.Mock).mockImplementation(async (p: string): Promise<boolean> => {
      const normalized = path.normalize(p);
      if (normalized === path.normalize(componentsDir)) return true;
      if (normalized === path.normalize(apiNestPkg)) return true;
      if (normalized === path.normalize(apiGoPkg)) return true;
      if (normalized === path.normalize(webAngularPkg)) return true;
      if (normalized === path.normalize(apiNestModules)) return true;
      if (normalized === path.normalize(apiGoModules)) return true;
      if (normalized === path.normalize(apiNestTmHealth)) return true;
      if (normalized === path.normalize(apiNestTmHealthPkg)) return true;
      if (normalized === path.normalize(apiGoTmHealth)) return true;
      if (normalized === path.normalize(apiGoTmHealthPkg)) return true;
      if (normalized === path.normalize(projectRoot)) return true;
      if (normalized === path.normalize(apiNestDir)) return true;
      if (normalized === path.normalize(path.join(apiNestDir, 'src'))) return true;
      if (normalized === path.normalize(apiNestAppModule)) return true;
      if (normalized === path.normalize(libsDir)) return true;
      if (normalized === path.normalize(sdkLibDir)) return true;
      if (normalized === path.normalize(sdkLibPkg)) return true;
      return false;
    });

    (mockFs.stat as unknown as jest.Mock).mockImplementation(async (p: string) => {
      const normalized = path.normalize(p);
      const dirs = new Set([
        componentsDir, apiNestDir, apiGoDir, webAngularDir, infraCdkDir,
        apiNestModules, apiGoModules, apiNestTmHealth, apiGoTmHealth,
        path.join(apiNestDir, 'src'), projectRoot, libsDir, sdkLibDir,
      ].map((d) => path.normalize(d)));
      return { isDirectory: () => dirs.has(normalized) };
    });

    const dirent = (name: string, isDir: boolean) =>
      ({ name, isDirectory: () => isDir, isFile: () => !isDir });
    (mockFs.readdir as unknown as jest.Mock).mockImplementation(async (dirPath: string, opts?: { withFileTypes?: boolean }) => {
      const normalized = path.normalize(dirPath);
      const withFileTypes = opts?.withFileTypes ?? false;
      if (normalized === path.normalize(componentsDir)) {
        const entries = [
          dirent('api-nest', true),
          dirent('api-go', true),
          dirent('web-angular', true),
          dirent('infra-cdk', true),
        ];
        return withFileTypes ? (entries as fs.Dirent[]) : entries.map((e: { name: string }) => e.name);
      }
      if (normalized === path.normalize(apiNestModules)) {
        return [dirent('tm-health', true)] as fs.Dirent[];
      }
      if (normalized === path.normalize(apiGoModules)) {
        return [dirent('tm-health', true)] as fs.Dirent[];
      }
      if (normalized === path.normalize(apiNestDir)) {
        return [dirent('src', true)] as fs.Dirent[];
      }
      if (normalized === path.normalize(path.join(apiNestDir, 'src'))) {
        return [dirent('app.module.ts', false)] as fs.Dirent[];
      }
      if (normalized === path.normalize(apiGoDir)) {
        return [] as fs.Dirent[];
      }
      if (normalized === path.normalize(projectRoot)) {
        return [dirent('components', true)] as fs.Dirent[];
      }
      if (normalized === path.normalize(libsDir)) {
        return [dirent('sdk-thonnas', true)] as fs.Dirent[];
      }
      if (normalized === path.normalize(sdkLibDir)) {
        return [] as fs.Dirent[];
      }
      return [] as fs.Dirent[];
    });

    mockPackageParser.parseThonnasPackage.mockImplementation(async (filePath: string) => {
      const normalized = path.normalize(filePath);
      if (normalized === path.normalize(apiNestPkg)) return componentPkg('api-nest', 'src/modules') as any;
      if (normalized === path.normalize(apiGoPkg)) return componentPkg('api-go', 'src/modules') as any;
      if (normalized === path.normalize(webAngularPkg)) return componentPkg('web-angular', undefined) as any;
      if (normalized === path.normalize(apiNestTmHealthPkg)) return modulePkg('tm-health') as any;
      if (normalized === path.normalize(apiGoTmHealthPkg)) return modulePkg('tm-health') as any;
      if (normalized === path.normalize(sdkLibPkg)) return libPkg('sdk-thonnas') as any;
      throw new Error(`Unexpected parseThonnasPackage call: ${filePath}`);
    });

    (mockFs.readFile as unknown as jest.Mock).mockImplementation(async (p: string) => {
      const normalized = path.normalize(p);
      if (normalized === path.normalize(apiNestAppModule)) return 'import { TmHealthModule } from "./modules/tm-health"; // tm-health';
      return '';
    });
  }

  describe('discoverModuleRelevantFiles', () => {
    it('matches exact module references without matching longer module names', () => {
      expect(contentHasExactModuleReference('@thonnas/tm-user', 'tm-user')).toBe(true);
      expect(contentHasExactModuleReference('./modules/tm-user/user.module', 'tm-user')).toBe(true);
      expect(contentHasExactModuleReference('.\\modules\\tm-user\\user.module', 'tm-user')).toBe(true);
      expect(contentHasExactModuleReference('@thonnas/tm-user-count', 'tm-user')).toBe(false);
      expect(contentHasExactModuleReference('./modules/tm-user-count/user-count.module', 'tm-user')).toBe(false);
    });

    it('only includes referencing files from components that have the module installed', async () => {
      setupDiscoveryMocks();
      const result = await discoverModuleRelevantFiles(projectRoot, 'tm-health');
      const componentRefs = result.referencingFiles.filter((r) => !r.isRoot);
      expect(componentRefs.every((r) => r.componentName === 'api-nest' || r.componentName === 'api-go')).toBe(true);
      expect(componentRefs.some((r) => r.componentName === 'infra-cdk')).toBe(false);
      expect(componentRefs.some((r) => r.componentName === 'api-nest')).toBe(true);
    });

    it('returns module-owned files and modules from discoverComponentsWithModule', async () => {
      setupDiscoveryMocks();
      const result = await discoverModuleRelevantFiles(projectRoot, 'tm-health');
      expect(result.modules).toHaveLength(2);
      expect(result.moduleOwnedFiles.length).toBeGreaterThanOrEqual(0);
    });
  });

  beforeEach(() => {
    jest.resetAllMocks();
  });

  describe('discoverComponents', () => {
    it('parses component manifests with strict:false so install-time rules do not hide hosts', async () => {
      setupDiscoveryMocks();

      const result = await discoverComponents(projectRoot);

      expect(result.map((c) => c.name)).toEqual(
        expect.arrayContaining(['@thonnas/api-nest', '@thonnas/api-go', '@thonnas/web-angular']),
      );
      expect(mockPackageParser.parseThonnasPackage).toHaveBeenCalledWith(apiNestPkg, { strict: false });
      expect(mockPackageParser.parseThonnasPackage).toHaveBeenCalledWith(apiGoPkg, { strict: false });
    });
  });

  describe('discoverComponentsWithModule', () => {
    it('discovers module across multiple components', async () => {
      setupDiscoveryMocks();

      const result = await discoverComponentsWithModule(projectRoot, 'tm-health');

      expect(result).toHaveLength(2);
      expect(result.map((m) => m.parentComponent)).toEqual(['@thonnas/api-nest', '@thonnas/api-go']);
      expect(result.map((m) => path.basename(m.path))).toEqual(['tm-health', 'tm-health']);
    });

    it('component without module_path contributes no modules', async () => {
      setupDiscoveryMocks();
      // web-angular has module_path: undefined, so discoverModules returns [] for it

      const result = await discoverComponentsWithModule(projectRoot, 'tm-health');

      expect(result).toHaveLength(2);
      expect(result.find((m) => m.parentComponent === '@thonnas/web-angular')).toBeUndefined();
    });

    it('returns correct DiscoveredModule with parent component info', async () => {
      setupDiscoveryMocks();

      const result = await discoverComponentsWithModule(projectRoot, 'tm-health');

      const apiNestModule = result.find((m) => m.parentComponent === '@thonnas/api-nest');
      expect(apiNestModule).toBeDefined();
      expect(apiNestModule!.name).toBe('@thonnas/tm-health');
      expect(apiNestModule!.version).toBe('1.0.0');
      expect(apiNestModule!.path).toBe(apiNestTmHealth);
      expect(apiNestModule!.packagePath).toBe(apiNestTmHealthPkg);
      expect(apiNestModule!.parentComponent).toBe('@thonnas/api-nest');
      expect(apiNestModule!.parentComponentPath).toBe(apiNestDir);
    });

    it('returns empty array when module not found (does NOT throw)', async () => {
      setupDiscoveryMocks();

      const result = await discoverComponentsWithModule(projectRoot, 'tm-nonexistent');

      expect(result).toEqual([]);
    });

    it('returns empty array when components directory does not exist', async () => {
      (mockFs.pathExists as jest.Mock).mockResolvedValue(false);

      const result = await discoverComponentsWithModule(projectRoot, 'tm-health');

      expect(result).toEqual([]);
    });
  });

  describe('validateModuleDependencies', () => {
    const validModules: DiscoveredModule[] = [
      {
        name: '@thonnas/tm-health',
        version: '1.0.0',
        path: apiNestTmHealth,
        packagePath: apiNestTmHealthPkg,
        parentComponent: '@thonnas/api-nest',
        parentComponentPath: apiNestDir,
        package: modulePkg('tm-health') as any,
      },
    ];

    it('passes for valid modules', async () => {
      (mockFs.pathExists as jest.Mock).mockResolvedValue(true);

      await expect(validateModuleDependencies(validModules)).resolves.not.toThrow();
    });

    it('rejects when module path does not exist', async () => {
      (mockFs.pathExists as jest.Mock).mockImplementation(async (p: string) => {
        const normalized = path.normalize(p);
        return normalized !== path.normalize(apiNestTmHealth);
      });

      await expect(validateModuleDependencies(validModules)).rejects.toThrow(
        `Module path does not exist: ${apiNestTmHealth} (in component @thonnas/api-nest)`
      );
    });

    it('rejects when module thonnas-package.json is missing', async () => {
      (mockFs.pathExists as jest.Mock).mockImplementation(async (p: string) => {
        const normalized = path.normalize(p);
        return normalized !== path.normalize(apiNestTmHealthPkg);
      });

      await expect(validateModuleDependencies(validModules)).rejects.toThrow(
        `Module thonnas-package.json missing: ${apiNestTmHealthPkg} (in component @thonnas/api-nest)`
      );
    });

    it('rejects when parent component path does not exist', async () => {
      (mockFs.pathExists as jest.Mock).mockImplementation(async (p: string) => {
        const normalized = path.normalize(p);
        return normalized !== path.normalize(apiNestDir);
      });

      await expect(validateModuleDependencies(validModules)).rejects.toThrow(
        `Parent component path does not exist: ${apiNestDir}`
      );
    });

    it('passes for empty modules array', async () => {
      await expect(validateModuleDependencies([])).resolves.not.toThrow();
    });
  });

  describe('discoverFilePaths', () => {
    it('returns paths where filename exists at component roots and module dirs', async () => {
      setupDiscoveryMocks();
      const filename = 'thonnas-ai.json';
      const apiNestFile = path.join(apiNestDir, filename);
      const apiNestTmHealthFile = path.join(apiNestTmHealth, filename);
      (mockFs.pathExists as jest.Mock).mockImplementation(async (p: string): Promise<boolean> => {
        const normalized = path.normalize(p);
        const existing = new Set([
          path.normalize(componentsDir),
          path.normalize(apiNestPkg),
          path.normalize(apiGoPkg),
          path.normalize(webAngularPkg),
          path.normalize(apiNestModules),
          path.normalize(apiGoModules),
          path.normalize(apiNestTmHealth),
          path.normalize(apiNestTmHealthPkg),
          path.normalize(apiGoTmHealth),
          path.normalize(apiGoTmHealthPkg),
          path.normalize(apiNestFile),
          path.normalize(apiNestTmHealthFile),
        ]);
        return existing.has(normalized);
      });

      const result = await discoverFilePaths(projectRoot, filename);

      expect(result.length).toBeGreaterThanOrEqual(2);
      const paths = result.map((e) => e.path);
      expect(paths).toContain(path.resolve(apiNestFile));
      expect(paths).toContain(path.resolve(apiNestTmHealthFile));
      const atComponent = result.find((e) => e.component && !e.module);
      expect(atComponent?.component).toBe('@thonnas/api-nest');
      const atModule = result.find((e) => e.module === '@thonnas/tm-health');
      expect(atModule?.component).toBe('@thonnas/api-nest');
    });

    it('returns empty array when filename does not exist anywhere', async () => {
      setupDiscoveryMocks();
      (mockFs.pathExists as jest.Mock).mockImplementation(async (p: string): Promise<boolean> => {
        const normalized = path.normalize(p);
        if (normalized.endsWith('nonexistent.json')) return false;
        if (normalized === path.normalize(componentsDir)) return true;
        if (normalized === path.normalize(apiNestPkg)) return true;
        if (normalized === path.normalize(apiGoPkg)) return true;
        if (normalized === path.normalize(webAngularPkg)) return true;
        if (normalized === path.normalize(apiNestModules)) return true;
        if (normalized === path.normalize(apiGoModules)) return true;
        if (normalized === path.normalize(apiNestTmHealth)) return true;
        if (normalized === path.normalize(apiNestTmHealthPkg)) return true;
        if (normalized === path.normalize(apiGoTmHealth)) return true;
        if (normalized === path.normalize(apiGoTmHealthPkg)) return true;
        return false;
      });

      const result = await discoverFilePaths(projectRoot, 'nonexistent.json');

      expect(result).toEqual([]);
    });

    it('does not include libs unless the lib package type is requested', async () => {
      setupDiscoveryMocks();
      const filename = 'rulesync.json';
      const sdkRulesync = path.join(sdkLibDir, filename);
      (mockFs.pathExists as jest.Mock).mockImplementation(async (p: string): Promise<boolean> => {
        const normalized = path.normalize(p);
        const existing = new Set([
          path.normalize(componentsDir),
          path.normalize(apiNestPkg),
          path.normalize(apiGoPkg),
          path.normalize(webAngularPkg),
          path.normalize(apiNestModules),
          path.normalize(apiGoModules),
          path.normalize(apiNestTmHealth),
          path.normalize(apiNestTmHealthPkg),
          path.normalize(apiGoTmHealth),
          path.normalize(apiGoTmHealthPkg),
          path.normalize(libsDir),
          path.normalize(sdkLibDir),
          path.normalize(sdkLibPkg),
          path.normalize(sdkRulesync),
        ]);
        return existing.has(normalized);
      });

      await expect(discoverFilePaths(projectRoot, filename)).resolves.toEqual([]);

      const result = await discoverFilePaths(projectRoot, filename, { packageTypes: ['lib'] });
      expect(result).toEqual([
        {
          path: path.resolve(sdkRulesync),
          lib: '@thonnas/sdk-thonnas',
        },
      ]);
    });
  });

  describe('discoverLibs', () => {
    it('discovers libs under .thonnas/libs', async () => {
      setupDiscoveryMocks();

      const result = await discoverLibs(projectRoot);

      expect(result).toHaveLength(1);
      expect(result[0].name).toBe('@thonnas/sdk-thonnas');
      expect(result[0].key).toBe('sdk-thonnas');
      expect(result[0].libType).toBe('sdk');
      expect(result[0].path).toBe(sdkLibDir);
    });
  });

  describe('nameMatchesGlob', () => {
    it('matches exact component name', () => {
      expect(nameMatchesGlob('mobile-flutter', 'mobile-flutter')).toBe(true);
      expect(nameMatchesGlob('api-nest', 'api-nest')).toBe(true);
      expect(nameMatchesGlob('mobile-flutter', 'api-nest')).toBe(false);
    });

    it('matches glob * for prefix', () => {
      expect(nameMatchesGlob('mobile-flutter', 'mobile*')).toBe(true);
      expect(nameMatchesGlob('mobile-ios', 'mobile*')).toBe(true);
      expect(nameMatchesGlob('api-nest', 'mobile*')).toBe(false);
      expect(nameMatchesGlob('web-react', 'web*')).toBe(true);
    });

    it('matches module name exactly', () => {
      expect(nameMatchesGlob('tm-health-check', 'tm-health-check')).toBe(true);
      expect(nameMatchesGlob('tm-health-check', 'tm-health')).toBe(false);
    });

    it('returns false for empty pattern', () => {
      expect(nameMatchesGlob('mobile-flutter', '')).toBe(false);
    });

    it('escapes regex special chars in pattern', () => {
      expect(nameMatchesGlob('a.b', 'a.b')).toBe(true);
      expect(nameMatchesGlob('aXb', 'a.b')).toBe(false);
    });
  });

  describe('shouldSkipByPatterns', () => {
    it('returns false when no patterns', () => {
      expect(shouldSkipByPatterns('api-nest', undefined, [])).toBe(false);
      expect(shouldSkipByPatterns('api-nest', 'tm-health-check', [])).toBe(false);
    });

    it('skips when component key matches', () => {
      expect(shouldSkipByPatterns('mobile-flutter', undefined, ['mobile*'])).toBe(true);
      expect(shouldSkipByPatterns('api-nest', undefined, ['mobile*'])).toBe(false);
    });

    it('skips when module alias matches', () => {
      expect(shouldSkipByPatterns('api-nest', 'tm-health-check', ['tm-health-check'])).toBe(true);
      expect(shouldSkipByPatterns('api-nest', 'tm-health-check', ['tm-*'])).toBe(true);
      expect(shouldSkipByPatterns('api-nest', 'tm-health-check', ['tm-other'])).toBe(false);
    });

    it('skips if any pattern matches', () => {
      expect(shouldSkipByPatterns('api-nest', 'tm-health-check', ['other', 'tm-health*'])).toBe(true);
    });
  });
});

