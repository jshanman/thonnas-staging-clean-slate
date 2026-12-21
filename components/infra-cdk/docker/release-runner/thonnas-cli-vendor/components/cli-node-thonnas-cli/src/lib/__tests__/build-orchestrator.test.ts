/**
 * Build orchestrator unit tests (script-based discovery and execution)
 */

import * as path from 'path';
import {
  discoverBuildableUnits,
  discoverBuildableWithOptions,
  getBuildScriptPath,
  discoverSetupUnits,
  discoverSetupWithOptions,
  getSetupScriptPath,
  getConfigSetupAfterScriptPath,
  discoverConfigSetupAfterUnits,
  applyComponentFilter,
  applyLibFilter,
  filterByModule,
  getRootDependencyOrder,
  computeBuildOrderForUnits,
  runBuildScript,
  runSetupScript,
  collectResults,
  getTestScriptPath,
  discoverTestableUnits,
  discoverTestableWithOptions,
  runTestScript,
  BuildResult,
  BuildUnit,
} from '../build-orchestrator';
import { discoverComponents, discoverModules, discoverLibs } from '../discovery';
import { resolveInstance } from '../local-instances/resolve';
import { resetInstanceCache } from '../thonnas-script-env';

jest.mock('../discovery', () => {
  const actual = jest.requireActual('../discovery') as typeof import('../discovery');
  return {
    ...actual,
    discoverComponents: jest.fn(),
    discoverModules: jest.fn(),
    discoverLibs: jest.fn(),
  };
});
jest.mock('../logger');
// @intent The orchestrator now asks for a local instance; mock it so these tests never touch a registry
jest.mock('../local-instances/resolve', () => ({
  resolveInstance: jest.fn().mockResolvedValue({
    instance: 'inst-test',
    primary: false,
    root: '/project',
    registered: true,
  }),
}));
jest.mock('fs-extra', () => ({
  pathExists: jest.fn(),
  readJson: jest.fn(),
}));
jest.mock('child_process', () => ({
  exec: jest.fn((_cmd: string, _optsOrCb: unknown, cb?: (err: Error | null, stdout: string, stderr: string) => void) => {
    const callback = typeof _optsOrCb === 'function' ? _optsOrCb : cb;
    if (callback) setImmediate(() => callback(null, '', ''));
  }),
  // @intent runTestScript uses execFile (not exec) so --journey/--grep pass through literally, never via shell string concatenation
  execFile: jest.fn(
    (_file: string, _args: string[], _optsOrCb: unknown, cb?: (err: Error | null, stdout: string, stderr: string) => void) => {
      const callback = typeof _optsOrCb === 'function' ? _optsOrCb : cb;
      if (callback) setImmediate(() => callback(null, '', ''));
    },
  ),
}));

const mockDiscoverComponents = discoverComponents as jest.MockedFunction<typeof discoverComponents>;
const mockDiscoverModules = discoverModules as jest.MockedFunction<typeof discoverModules>;
const mockResolveInstance = resolveInstance as unknown as jest.Mock;
const mockDiscoverLibs = discoverLibs as jest.MockedFunction<typeof discoverLibs>;
const fs = require('fs-extra') as { pathExists: jest.Mock; readJson: jest.Mock };
const childProcess = require('child_process') as { exec: jest.Mock; execFile: jest.Mock };

function mkUnit(componentKey: string, unitPath: string, moduleAlias?: string): BuildUnit {
  return {
    path: unitPath,
    scriptPath: path.join(unitPath, 'scripts/build.sh'),
    componentKey,
    moduleAlias,
  };
}

function mkLib(key: string) {
  return {
    name: `@thonnas/${key}`,
    version: '1.0.0',
    path: path.join('/project/.thonnas/libs', key),
    packagePath: path.join('/project/.thonnas/libs', key, 'thonnas-package.json'),
    package: { thonnas: { package_type: 'lib', key } },
    key,
  } as any;
}

beforeEach(() => {
  mockDiscoverLibs.mockResolvedValue([]);
});

describe('discoverBuildableUnits', () => {
  it('returns units for components and modules that have scripts/build.sh', async () => {
    const comp = {
      name: '@thonnas/api-nest',
      version: '1.0.0',
      path: path.join('/project/components', 'api-nest'),
      packagePath: path.join('/project/components', 'api-nest', 'thonnas-package.json'),
      package: { thonnas: { package_type: 'component', key: 'api-nest', module_path: 'src/modules' } },
    } as any;
    const mod = {
      name: 'tm-auth',
      path: path.join(comp.path, 'src/modules', 'tm-auth'),
      parentComponent: '@thonnas/api-nest',
      parentComponentPath: comp.path,
    } as any;
    mockDiscoverComponents.mockResolvedValue([comp]);
    mockDiscoverModules.mockResolvedValue([mod]);
    fs.pathExists.mockImplementation((p: string) => {
      if (p === path.join(comp.path, 'scripts/build.sh')) return Promise.resolve(true);
      if (p === path.join(mod.path, 'scripts/build.sh')) return Promise.resolve(true);
      return Promise.resolve(false);
    });
    const result = await discoverBuildableUnits('/project');
    expect(result).toHaveLength(2);
    expect(result[0].componentKey).toBe('api-nest');
    expect(result[0].path).toBe(comp.path);
    expect(result[0].componentType).toBe('');
    expect(result[1].componentKey).toBe('api-nest');
    expect(result[1].moduleAlias).toBe('tm-auth');
  });

  it('skips components and modules without scripts/build.sh', async () => {
    const comp = {
      name: '@thonnas/web-angular',
      path: path.join('/project/components', 'web-angular'),
      packagePath: path.join('/project/components', 'web-angular', 'thonnas-package.json'),
      package: { thonnas: { package_type: 'component', key: 'web-angular' } },
    } as any;
    mockDiscoverComponents.mockResolvedValue([comp]);
    mockDiscoverModules.mockResolvedValue([]);
    fs.pathExists.mockResolvedValue(false);
    const result = await discoverBuildableUnits('/project');
    expect(result).toHaveLength(0);
  });
});

describe('applyComponentFilter', () => {
  it('returns all when no componentKey', () => {
    const a = mkUnit('api-nest', '/project/components/api-nest');
    const b = mkUnit('api-go', '/project/components/api-go');
    const result = applyComponentFilter([a, b]);
    expect(result).toHaveLength(2);
  });

  it('filters to component when componentKey provided', () => {
    const a = mkUnit('api-nest', '/project/components/api-nest');
    const b = mkUnit('api-go', '/project/components/api-go');
    const result = applyComponentFilter([a, b], 'api-go');
    expect(result).toHaveLength(1);
    expect(result[0].componentKey).toBe('api-go');
  });

  it('does not select libs when filtering by componentKey', () => {
    const lib = { ...mkUnit('api-nest', '/project/.thonnas/libs/api-nest'), isLib: true };
    const comp = mkUnit('api-nest', '/project/components/api-nest');
    const result = applyComponentFilter([lib, comp], 'api-nest');
    expect(result).toHaveLength(1);
    expect(result[0]).toBe(comp);
  });
});

describe('applyLibFilter', () => {
  it('filters to a lib when libKey provided', () => {
    const lib = { ...mkUnit('fake-lib', '/project/.thonnas/libs/fake-lib'), isLib: true };
    const comp = mkUnit('api-nest', '/project/components/api-nest');
    const result = applyLibFilter([lib, comp], 'fake-lib');
    expect(result).toHaveLength(1);
    expect(result[0].componentKey).toBe('fake-lib');
  });
});

describe('filterByModule', () => {
  it('filters to module when moduleKey provided', () => {
    const u1 = mkUnit('api-nest', '/project/components/api-nest');
    const u2 = mkUnit('api-nest', '/project/components/api-nest/src/modules/tm-auth', 'tm-auth');
    const result = filterByModule([u1, u2], 'tm-auth');
    expect(result).toHaveLength(1);
    expect(result[0].moduleAlias).toBe('tm-auth');
  });
});

describe('discoverBuildableWithOptions', () => {
  it('returns filtered units with componentKey and skipIfMissing', async () => {
    const comp1 = {
      name: '@thonnas/api-nest',
      path: path.join('/project/components', 'api-nest'),
      packagePath: path.join('/project/components', 'api-nest', 'thonnas-package.json'),
      package: { thonnas: { package_type: 'component', key: 'api-nest' } },
    } as any;
    const comp2 = {
      name: '@thonnas/api-go',
      path: path.join('/project/components', 'api-go'),
      packagePath: path.join('/project/components', 'api-go', 'thonnas-package.json'),
      package: { thonnas: { package_type: 'component', key: 'api-go' } },
    } as any;
    mockDiscoverComponents.mockResolvedValue([comp1, comp2]);
    mockDiscoverModules.mockResolvedValue([]);
    fs.pathExists.mockImplementation((p: string) =>
      Promise.resolve(p === path.join(comp1.path, 'scripts/build.sh') || p === path.join(comp2.path, 'scripts/build.sh')),
    );
    const result = await discoverBuildableWithOptions('/project', {
      componentKey: 'api-nest',
      skipIfMissing: true,
    });
    expect(result).toHaveLength(1);
    expect(result[0].componentKey).toBe('api-nest');
  });
});

describe('getRootDependencyOrder', () => {
  it('returns null when root has no thonnas-package.json or no dependencies', async () => {
    const fs = require('fs-extra') as { readJson: jest.Mock };
    fs.readJson = jest.fn().mockResolvedValue({});
    const result = await getRootDependencyOrder('/project');
    expect(result).toBeNull();
  });

  it('returns component keys in dependency order from root dependencies', async () => {
    const fs = require('fs-extra') as { readJson: jest.Mock };
    fs.readJson = jest.fn().mockResolvedValue({
      dependencies: {
        '@thonnas/infra-docker': '^1.0.0',
        '@thonnas/config-thonnas': '^1.0.0',
        '@thonnas/api-nest': '^1.0.0',
      },
    });
    const result = await getRootDependencyOrder('/project');
    expect(result).toEqual(['infra-docker', 'config-thonnas', 'api-nest']);
  });
});

describe('computeBuildOrderForUnits', () => {
  it('places infra-docker first', () => {
    const infra = mkUnit('infra-docker', '/project/components/infra-docker');
    const api = mkUnit('api-nest', '/project/components/api-nest');
    const result = computeBuildOrderForUnits([api, infra]);
    expect(result[0].componentKey).toBe('infra-docker');
    expect(result).toHaveLength(2);
  });

  it('sorts rest by componentKey then moduleAlias', () => {
    const api = mkUnit('api-nest', '/project/components/api-nest');
    const web = mkUnit('web-angular', '/project/components/web-angular');
    const config = mkUnit('config-thonnas', '/project/components/config-thonnas');
    const result = computeBuildOrderForUnits([web, api, config]);
    expect(result.map((u) => u.componentKey)).toEqual(['api-nest', 'config-thonnas', 'web-angular']);
  });

  it('orders by root dependency order when provided', () => {
    const config = mkUnit('config-thonnas', '/project/components/config-thonnas');
    const api = mkUnit('api-nest', '/project/components/api-nest');
    const web = mkUnit('web-angular', '/project/components/web-angular');
    const dependencyOrder = ['config-thonnas', 'api-nest', 'web-angular'];
    const result = computeBuildOrderForUnits([web, api, config], dependencyOrder);
    expect(result.map((u) => u.componentKey)).toEqual(['config-thonnas', 'api-nest', 'web-angular']);
  });

  it('places infra tier before rest (key starts with infra-)', () => {
    const infra = mkUnit('infra-docker', '/project/components/infra-docker');
    const config = mkUnit('config-thonnas', '/project/components/config-thonnas');
    const api = mkUnit('api-nest', '/project/components/api-nest');
    const dependencyOrder = ['api-nest', 'config-thonnas', 'infra-docker'];
    const result = computeBuildOrderForUnits([api, config, infra], dependencyOrder);
    expect(result[0].componentKey).toBe('infra-docker');
    expect(result.map((u) => u.componentKey)).toEqual(['infra-docker', 'api-nest', 'config-thonnas']);
  });

  it('places tooling (componentType) before ai, infra, rest', () => {
    const config = mkUnit('config-thonnas', '/project/components/config-thonnas');
    (config as BuildUnit).componentType = 'config';
    const api = mkUnit('api-nest', '/project/components/api-nest');
    (api as BuildUnit).componentType = 'api';
    const ai = mkUnit('ai-llm-thonnas', '/project/components/ai-llm-thonnas');
    (ai as BuildUnit).componentType = 'ai-llm';
    const result = computeBuildOrderForUnits([api, ai, config]);
    expect(result.map((u) => u.componentKey)).toEqual(['config-thonnas', 'ai-llm-thonnas', 'api-nest']);
  });

  it('places lib units before component units regardless of input order', () => {
    const libZ = { ...mkUnit('z-lib', '/project/.thonnas/libs/z-lib'), isLib: true };
    const libA = { ...mkUnit('a-lib', '/project/.thonnas/libs/a-lib'), isLib: true };
    const api = mkUnit('api-nest', '/project/components/api-nest');
    const result = computeBuildOrderForUnits([api, libZ, libA]);
    expect(result.map((u) => u.componentKey)).toEqual(['a-lib', 'z-lib', 'api-nest']);
  });
});

describe('runBuildScript', () => {
  it('runs bash script and returns success', async () => {
    const unit = mkUnit('api-nest', '/project/components/api-nest');
    const result = await runBuildScript(unit, '/project');
    expect(result.status).toBe('success');
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('runs the script under the checkout instance (allocate mode)', async () => {
    mockResolveInstance.mockClear();
    resetInstanceCache();
    const unit = mkUnit('api-nest', '/project/components/api-nest');
    await runBuildScript(unit, '/project');
    expect(mockResolveInstance).toHaveBeenCalledWith('/project', expect.objectContaining({ mode: 'allocate' }));
    expect(childProcess.exec).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ env: expect.objectContaining({ THONNAS_INSTANCE: 'inst-test', THONNAS_INSTANCE_PRIMARY: 'false' }) }),
      expect.any(Function),
    );
  });
});

describe('runSetupScript', () => {
  it('runs the script under the checkout instance (allocate mode)', async () => {
    mockResolveInstance.mockClear();
    resetInstanceCache();
    const unit = mkUnit('api-nest', '/project/components/api-nest');
    await runSetupScript(unit, '/project');
    expect(mockResolveInstance).toHaveBeenCalledWith('/project', expect.objectContaining({ mode: 'allocate' }));
  });
});

const fooComponentPath = '/project/components/foo';
describe('getBuildScriptPath', () => {
  it('returns build.sh when present (env defaults to development, build.development.sh absent)', async () => {
    const buildSh = path.join(fooComponentPath, 'scripts/build.sh');
    fs.pathExists.mockImplementation((p: string) => Promise.resolve(p === buildSh));
    const result = await getBuildScriptPath(fooComponentPath);
    expect(result).toBe(buildSh);
  });

  it('returns build.<env>.sh when env provided and present', async () => {
    const buildProd = path.join(fooComponentPath, 'scripts/build.production.sh');
    fs.pathExists.mockImplementation((p: string) => Promise.resolve(p === buildProd));
    const result = await getBuildScriptPath(fooComponentPath, 'production');
    expect(result).toBe(buildProd);
  });

  it('falls back to build.sh when env provided but build.<env>.sh missing', async () => {
    const buildSh = path.join(fooComponentPath, 'scripts/build.sh');
    fs.pathExists.mockImplementation((p: string) => Promise.resolve(p === buildSh));
    const result = await getBuildScriptPath(fooComponentPath, 'production');
    expect(result).toBe(buildSh);
  });

  it('returns null when no build script exists', async () => {
    fs.pathExists.mockResolvedValue(false);
    const result = await getBuildScriptPath(fooComponentPath, 'development');
    expect(result).toBeNull();
  });
});

describe('getSetupScriptPath', () => {
  it('returns setup.sh when present and no env', async () => {
    const setupSh = path.join(fooComponentPath, 'scripts/setup.sh');
    fs.pathExists.mockImplementation((p: string) => Promise.resolve(p === setupSh));
    const result = await getSetupScriptPath(fooComponentPath);
    expect(result).toBe(setupSh);
  });

  it('returns setup.<env>.sh when env provided and present', async () => {
    const setupDev = path.join(fooComponentPath, 'scripts/setup.development.sh');
    fs.pathExists.mockImplementation((p: string) => Promise.resolve(p === setupDev));
    const result = await getSetupScriptPath(fooComponentPath, 'development');
    expect(result).toBe(setupDev);
  });

  it('falls back to setup.sh when env provided but setup.<env>.sh missing', async () => {
    const setupSh = path.join(fooComponentPath, 'scripts/setup.sh');
    fs.pathExists.mockImplementation((p: string) => Promise.resolve(p === setupSh));
    const result = await getSetupScriptPath(fooComponentPath, 'development');
    expect(result).toBe(setupSh);
  });

  it('returns null when no setup script exists', async () => {
    fs.pathExists.mockResolvedValue(false);
    const result = await getSetupScriptPath(fooComponentPath, 'development');
    expect(result).toBeNull();
  });
});

describe('getConfigSetupAfterScriptPath', () => {
  it('returns config.setup.after.sh when present and no env', async () => {
    const afterSh = path.join(fooComponentPath, 'scripts/config.setup.after.sh');
    fs.pathExists.mockImplementation((p: string) => Promise.resolve(p === afterSh));
    const result = await getConfigSetupAfterScriptPath(fooComponentPath);
    expect(result).toBe(afterSh);
  });

  it('returns env variant when env provided and present', async () => {
    const afterBeta = path.join(fooComponentPath, 'scripts/config.setup.after.beta.sh');
    fs.pathExists.mockImplementation((p: string) => Promise.resolve(p === afterBeta));
    const result = await getConfigSetupAfterScriptPath(fooComponentPath, 'beta');
    expect(result).toBe(afterBeta);
  });

  it('falls back to generic when env provided but env variant missing', async () => {
    const afterSh = path.join(fooComponentPath, 'scripts/config.setup.after.sh');
    fs.pathExists.mockImplementation((p: string) => Promise.resolve(p === afterSh));
    const result = await getConfigSetupAfterScriptPath(fooComponentPath, 'beta');
    expect(result).toBe(afterSh);
  });

  it('without env returns only generic even if env-specific exists', async () => {
    const afterSh = path.join(fooComponentPath, 'scripts/config.setup.after.sh');
    const afterBeta = path.join(fooComponentPath, 'scripts/config.setup.after.beta.sh');
    fs.pathExists.mockImplementation((p: string) => Promise.resolve(p === afterSh || p === afterBeta));
    const result = await getConfigSetupAfterScriptPath(fooComponentPath);
    expect(result).toBe(afterSh);
  });

  it('returns null when no after-script exists', async () => {
    fs.pathExists.mockResolvedValue(false);
    const result = await getConfigSetupAfterScriptPath(fooComponentPath, 'beta');
    expect(result).toBeNull();
  });
});

describe('discoverConfigSetupAfterUnits', () => {
  it('returns units for components that have an after-script', async () => {
    const comp = {
      name: '@thonnas/api-nest',
      version: '1.0.0',
      path: path.join('/project/components', 'api-nest'),
      packagePath: path.join('/project/components', 'api-nest', 'thonnas-package.json'),
      package: { thonnas: { package_type: 'component', key: 'api-nest' } },
    } as any;
    mockDiscoverComponents.mockResolvedValue([comp]);
    mockDiscoverModules.mockResolvedValue([]);
    fs.pathExists.mockImplementation((p: string) =>
      Promise.resolve(p === path.join(comp.path, 'scripts/config.setup.after.sh')),
    );
    const result = await discoverConfigSetupAfterUnits('/project');
    expect(result).toHaveLength(1);
    expect(result[0].componentKey).toBe('api-nest');
    expect(result[0].scriptPath).toBe(path.join(comp.path, 'scripts/config.setup.after.sh'));
  });

  it('includes modules that have an after-script', async () => {
    const comp = {
      name: '@thonnas/web-docs',
      version: '1.0.0',
      path: path.join('/project/components', 'web-docs'),
      packagePath: path.join('/project/components', 'web-docs', 'thonnas-package.json'),
      package: { thonnas: { package_type: 'component', key: 'web-docs' } },
    } as any;
    const mod = {
      name: '@thonnas/tm-docs',
      path: path.join(comp.path, 'modules', 'tm-docs'),
      packagePath: path.join(comp.path, 'modules', 'tm-docs', 'thonnas-package.json'),
      package: { thonnas: { package_type: 'module' } },
    } as any;
    mockDiscoverComponents.mockResolvedValue([comp]);
    mockDiscoverModules.mockResolvedValue([mod]);
    fs.pathExists.mockImplementation((p: string) =>
      Promise.resolve(p === path.join(mod.path, 'scripts/config.setup.after.sh')),
    );
    const result = await discoverConfigSetupAfterUnits('/project');
    expect(result).toHaveLength(1);
    expect(result[0].moduleAlias).toBe('tm-docs');
  });
});

describe('discoverSetupUnits', () => {
  it('returns units for components that have setup script', async () => {
    const comp = {
      name: '@thonnas/api-nest',
      version: '1.0.0',
      path: path.join('/project/components', 'api-nest'),
      packagePath: path.join('/project/components', 'api-nest', 'thonnas-package.json'),
      package: { thonnas: { package_type: 'component', key: 'api-nest' } },
    } as any;
    mockDiscoverComponents.mockResolvedValue([comp]);
    mockDiscoverModules.mockResolvedValue([]);
    fs.pathExists.mockImplementation((p: string) =>
      Promise.resolve(p === path.join(comp.path, 'scripts/setup.sh')),
    );
    const result = await discoverSetupUnits('/project');
    expect(result).toHaveLength(1);
    expect(result[0].componentKey).toBe('api-nest');
    expect(result[0].scriptPath).toBe(path.join(comp.path, 'scripts/setup.sh'));
  });
});

describe('lib lifecycle units', () => {
  const lib = mkLib('fake-lib');
  const comp = {
    name: '@thonnas/api-nest',
    version: '1.0.0',
    path: path.join('/project/components', 'api-nest'),
    packagePath: path.join('/project/components', 'api-nest', 'thonnas-package.json'),
    package: { thonnas: { package_type: 'component', key: 'api-nest' } },
  } as any;

  beforeEach(() => {
    mockDiscoverLibs.mockResolvedValue([lib]);
    mockDiscoverComponents.mockResolvedValue([comp]);
    mockDiscoverModules.mockResolvedValue([]);
  });

  it('discovers a lib with setup.sh before the component', async () => {
    fs.pathExists.mockImplementation((p: string) =>
      Promise.resolve(
        p === path.join(lib.path, 'scripts/setup.sh') || p === path.join(comp.path, 'scripts/setup.sh'),
      ),
    );
    const result = await discoverSetupUnits('/project');
    expect(result.map((u) => u.componentKey)).toEqual(['fake-lib', 'api-nest']);
    expect(result[0].isLib).toBe(true);
    expect(result[0].moduleAlias).toBeUndefined();
  });

  it('prefers setup.<env>.sh on a lib when present', async () => {
    fs.pathExists.mockImplementation((p: string) =>
      Promise.resolve(p === path.join(lib.path, 'scripts/setup.beta.sh')),
    );
    const result = await discoverSetupUnits('/project', 'beta');
    expect(result).toHaveLength(1);
    expect(result[0].scriptPath).toBe(path.join(lib.path, 'scripts/setup.beta.sh'));
  });

  it('omits a lib with no setup script', async () => {
    fs.pathExists.mockImplementation((p: string) =>
      Promise.resolve(p === path.join(comp.path, 'scripts/setup.sh')),
    );
    const result = await discoverSetupUnits('/project');
    expect(result.map((u) => u.componentKey)).toEqual(['api-nest']);
  });

  it('discovers a lib with build.sh before the component', async () => {
    fs.pathExists.mockImplementation((p: string) =>
      Promise.resolve(
        p === path.join(lib.path, 'scripts/build.sh') || p === path.join(comp.path, 'scripts/build.sh'),
      ),
    );
    const result = await discoverBuildableUnits('/project');
    expect(result.map((u) => u.componentKey)).toEqual(['fake-lib', 'api-nest']);
    expect(result[0].isLib).toBe(true);
  });

  it('discovers a lib config.setup.after.sh before the component', async () => {
    fs.pathExists.mockImplementation((p: string) =>
      Promise.resolve(
        p === path.join(lib.path, 'scripts/config.setup.after.sh') ||
          p === path.join(comp.path, 'scripts/config.setup.after.sh'),
      ),
    );
    const result = await discoverConfigSetupAfterUnits('/project');
    expect(result.map((u) => u.componentKey)).toEqual(['fake-lib', 'api-nest']);
    expect(result[0].isLib).toBe(true);
  });

  it('prefers config.setup.after.<env>.sh on a lib', async () => {
    fs.pathExists.mockImplementation((p: string) =>
      Promise.resolve(p === path.join(lib.path, 'scripts/config.setup.after.beta.sh')),
    );
    const result = await discoverConfigSetupAfterUnits('/project', 'beta');
    expect(result).toHaveLength(1);
    expect(result[0].scriptPath).toBe(path.join(lib.path, 'scripts/config.setup.after.beta.sh'));
  });

  it('filters to one lib with --lib and does not select it via --component', async () => {
    fs.pathExists.mockImplementation((p: string) =>
      Promise.resolve(
        p === path.join(lib.path, 'scripts/build.sh') || p === path.join(comp.path, 'scripts/build.sh'),
      ),
    );
    const byLib = await discoverBuildableWithOptions('/project', { libKey: 'fake-lib' });
    expect(byLib).toHaveLength(1);
    expect(byLib[0].isLib).toBe(true);
    const byComponent = await discoverBuildableWithOptions('/project', { componentKey: 'fake-lib' });
    expect(byComponent).toHaveLength(0);
    const byCompName = await discoverBuildableWithOptions('/project', { componentKey: 'api-nest' });
    expect(byCompName.map((u) => u.componentKey)).toEqual(['api-nest']);
  });

  it('skips a lib key with --skip', async () => {
    fs.pathExists.mockImplementation((p: string) =>
      Promise.resolve(
        p === path.join(lib.path, 'scripts/setup.sh') || p === path.join(comp.path, 'scripts/setup.sh'),
      ),
    );
    const result = await discoverSetupWithOptions('/project', { skip: ['fake-lib'] });
    expect(result.map((u) => u.componentKey)).toEqual(['api-nest']);
  });
});

describe('collectResults', () => {
  it('aggregates success/failed/skipped counts', () => {
    const results: BuildResult[] = [
      { componentKey: 'a', status: 'success', durationMs: 1000, path: '/a' },
      { componentKey: 'b', status: 'failed', durationMs: 500, error: 'err', path: '/b' },
      { componentKey: 'c', status: 'success', durationMs: 2000, path: '/c' },
    ];
    const report = collectResults(results, 3500);
    expect(report.total).toBe(3);
    expect(report.success).toBe(2);
    expect(report.failed).toBe(1);
    expect(report.skipped).toBe(0);
    expect(report.durationMs).toBe(3500);
    expect(report.results).toBe(results);
  });
});

// @intent FEAT-012 US-6 — test-script sibling functions, mirroring the build-script suites above
describe('getTestScriptPath', () => {
  const fooPath = '/project/components/foo';

  it('returns test.sh when no suite given and test.sh present', async () => {
    const testSh = path.join(fooPath, 'scripts/test.sh');
    fs.pathExists.mockImplementation((p: string) => Promise.resolve(p === testSh));
    const result = await getTestScriptPath(fooPath);
    expect(result).toBe(testSh);
  });

  it('returns test.<suite>.sh when suite provided and present', async () => {
    const suiteSh = path.join(fooPath, 'scripts/test.unit.sh');
    fs.pathExists.mockImplementation((p: string) => Promise.resolve(p === suiteSh));
    const result = await getTestScriptPath(fooPath, 'unit');
    expect(result).toBe(suiteSh);
  });

  it('falls back to test.sh when suite provided but test.<suite>.sh absent', async () => {
    const testSh = path.join(fooPath, 'scripts/test.sh');
    fs.pathExists.mockImplementation((p: string) => Promise.resolve(p === testSh));
    const result = await getTestScriptPath(fooPath, 'unit');
    expect(result).toBe(testSh);
  });

  it('does not assume a default suite the way build assumes a default env (AC-6.2)', async () => {
    // @intent No scripts/test.<anything>.sh should ever be probed when suite is omitted
    fs.pathExists.mockImplementation((p: string) =>
      Promise.resolve(p === path.join(fooPath, 'scripts/test.sh')),
    );
    await getTestScriptPath(fooPath);
    const probedPaths = fs.pathExists.mock.calls.map((c: unknown[]) => c[0]);
    expect(probedPaths.some((p) => /test\.\w+\.sh$/.test(p as string))).toBe(false);
  });

  it('returns null when neither script exists', async () => {
    fs.pathExists.mockResolvedValue(false);
    const result = await getTestScriptPath(fooPath, 'unit');
    expect(result).toBeNull();
  });
});

describe('discoverTestableUnits', () => {
  it('returns units for components and modules that have test scripts', async () => {
    const comp = {
      name: '@thonnas/api-nest',
      version: '1.0.0',
      path: path.join('/project/components', 'api-nest'),
      packagePath: path.join('/project/components', 'api-nest', 'thonnas-package.json'),
      package: { thonnas: { package_type: 'component', key: 'api-nest', module_path: 'src/modules' } },
    } as any;
    const mod = {
      name: 'tm-auth',
      path: path.join(comp.path, 'src/modules', 'tm-auth'),
      parentComponent: '@thonnas/api-nest',
      parentComponentPath: comp.path,
    } as any;
    mockDiscoverComponents.mockResolvedValue([comp]);
    mockDiscoverModules.mockResolvedValue([mod]);
    fs.pathExists.mockImplementation((p: string) => {
      if (p === path.join(comp.path, 'scripts/test.sh')) return Promise.resolve(true);
      if (p === path.join(mod.path, 'scripts/test.sh')) return Promise.resolve(true);
      return Promise.resolve(false);
    });
    const result = await discoverTestableUnits('/project');
    expect(result).toHaveLength(2);
    expect(result[0].componentKey).toBe('api-nest');
    expect(result[1].moduleAlias).toBe('tm-auth');
  });

  it('skips components and modules without test scripts', async () => {
    const comp = {
      name: '@thonnas/web-angular',
      path: path.join('/project/components', 'web-angular'),
      packagePath: path.join('/project/components', 'web-angular', 'thonnas-package.json'),
      package: { thonnas: { package_type: 'component', key: 'web-angular' } },
    } as any;
    mockDiscoverComponents.mockResolvedValue([comp]);
    mockDiscoverModules.mockResolvedValue([]);
    fs.pathExists.mockResolvedValue(false);
    const result = await discoverTestableUnits('/project');
    expect(result).toHaveLength(0);
  });
});

describe('discoverTestableWithOptions', () => {
  it('applies --component/--module/--skip filters identically to build (AC-6.1)', async () => {
    const compA = {
      name: '@thonnas/api-nest',
      path: path.join('/project/components', 'api-nest'),
      packagePath: path.join('/project/components', 'api-nest', 'thonnas-package.json'),
      package: { thonnas: { package_type: 'component', key: 'api-nest' } },
    } as any;
    const compB = {
      name: '@thonnas/api-go',
      path: path.join('/project/components', 'api-go'),
      packagePath: path.join('/project/components', 'api-go', 'thonnas-package.json'),
      package: { thonnas: { package_type: 'component', key: 'api-go' } },
    } as any;
    mockDiscoverComponents.mockResolvedValue([compA, compB]);
    mockDiscoverModules.mockResolvedValue([]);
    fs.pathExists.mockResolvedValue(true);
    const scoped = await discoverTestableWithOptions('/project', { componentKey: 'api-go' });
    expect(scoped.map((u) => u.componentKey)).toEqual(['api-go']);
    const skipped = await discoverTestableWithOptions('/project', { skip: ['api-go'] });
    expect(skipped.map((u) => u.componentKey)).toEqual(['api-nest']);
  });
});

describe('runTestScript', () => {
  afterEach(() => {
    childProcess.execFile.mockImplementation(
      (_file: string, _args: string[], _optsOrCb: unknown, cb?: (err: Error | null, stdout: string, stderr: string) => void) => {
        const callback = typeof _optsOrCb === 'function' ? _optsOrCb : cb;
        if (callback) setImmediate(() => callback(null, '', ''));
      },
    );
  });

  it('runs via execFile (not a shell string) and returns success', async () => {
    const unit = mkUnit('api-nest', '/project/components/api-nest');
    const result = await runTestScript(unit, '/project');
    expect(result.status).toBe('success');
    expect(childProcess.execFile).toHaveBeenCalledWith(
      'bash',
      [unit.scriptPath],
      expect.anything(),
      expect.anything(),
    );
  });

  it('passes extraArgs through literally as separate argv entries, not shell-concatenated', async () => {
    const unit = mkUnit('api-nest', '/project/components/api-nest');
    await runTestScript(unit, '/project', 'unit', { extraArgs: ['--journey', 'a.b; rm -rf /'] });
    expect(childProcess.execFile).toHaveBeenCalledWith(
      'bash',
      [unit.scriptPath, '--journey', 'a.b; rm -rf /'],
      expect.anything(),
      expect.anything(),
    );
  });

  it('returns failed status when the script exits nonzero (mixed-coverage case, L-6)', async () => {
    childProcess.execFile.mockImplementation(
      (_file: string, _args: string[], _optsOrCb: unknown, cb?: (err: Error | null, stdout: string, stderr: string) => void) => {
        const callback = typeof _optsOrCb === 'function' ? _optsOrCb : cb;
        const err = Object.assign(new Error('Command failed'), { stdout: 'out', stderr: 'err' });
        if (callback) setImmediate(() => callback(err, '', ''));
      },
    );
    const unit = mkUnit('api-go', '/project/components/api-go');
    const result = await runTestScript(unit, '/project');
    expect(result.status).toBe('failed');
    expect(result.error).toContain('Command failed');
  });
});

