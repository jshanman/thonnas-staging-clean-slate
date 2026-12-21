import * as os from 'os';
import * as fs from 'fs-extra';
import * as path from 'path';
import { discoverAiSyncScriptUnits, runAiSyncScripts } from '../ai-sync-script-runner';
import type { DiscoveredComponent, DiscoveredLib, DiscoveredModule } from '../../discovery';

describe('ai-sync.sh discovery + execution', () => {
  let tmp: string;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-ai-sync-script-'));
  });
  afterEach(() => fs.removeSync(tmp));

  function fakeLib(key: string): DiscoveredLib {
    const libPath = path.join(tmp, 'libs', key);
    fs.ensureDirSync(libPath);
    return { name: `@thonnas/${key}`, version: '1.0.0', path: libPath, packagePath: '', package: {} as never, key };
  }

  function fakeComponent(key: string): DiscoveredComponent {
    const compPath = path.join(tmp, 'components', key);
    fs.ensureDirSync(compPath);
    return { name: `@thonnas/${key}`, version: '1.0.0', path: compPath, packagePath: '', package: {} as never };
  }

  function fakeModule(parentPath: string, parentName: string, name: string): DiscoveredModule {
    const modPath = path.join(parentPath, 'modules', name);
    fs.ensureDirSync(modPath);
    return {
      name: `@thonnas/${name}`,
      version: '1.0.0',
      path: modPath,
      packagePath: '',
      package: {} as never,
      parentComponent: parentName,
      parentComponentPath: parentPath,
    };
  }

  it('finds no units when nothing declares scripts/ai-sync.sh', async () => {
    const lib = fakeLib('sdk');
    const units = await discoverAiSyncScriptUnits([lib], [], []);
    expect(units).toEqual([]);
  });

  it('discovers libs, components, and modules that declare scripts/ai-sync.sh, libs first and sorted', async () => {
    const libB = fakeLib('zzz-lib');
    const libA = fakeLib('aaa-lib');
    const component = fakeComponent('api');
    const mod = fakeModule(component.path, component.name, 'tm-health');

    for (const unit of [libA, libB, component, mod]) {
      fs.ensureDirSync(path.join(unit.path, 'scripts'));
      fs.writeFileSync(path.join(unit.path, 'scripts', 'ai-sync.sh'), '#!/usr/bin/env bash\ntrue\n');
    }

    const units = await discoverAiSyncScriptUnits([libB, libA], [component], [mod]);
    expect(units.map((u) => u.label)).toEqual(['aaa-lib', 'zzz-lib', 'api', `${component.name}:tm-health`]);
  });

  it('runs each discovered script with THONNAS_PROJECT_ROOT set', async () => {
    const lib = fakeLib('sdk');
    fs.ensureDirSync(path.join(lib.path, 'scripts'));
    const outFile = path.join(tmp, 'out.txt');
    fs.writeFileSync(
      path.join(lib.path, 'scripts', 'ai-sync.sh'),
      `#!/usr/bin/env bash\necho "$THONNAS_PROJECT_ROOT" > "${outFile.replace(/\\/g, '/')}"\n`,
    );

    const units = await discoverAiSyncScriptUnits([lib], [], []);
    await runAiSyncScripts(tmp, units, { quiet: true });

    const written = fs.readFileSync(outFile, 'utf8').trim();
    expect(written.replace(/\\/g, '/')).toBe(tmp.replace(/\\/g, '/'));
  });

  it('rejects when a script exits non-zero', async () => {
    const lib = fakeLib('sdk');
    fs.ensureDirSync(path.join(lib.path, 'scripts'));
    fs.writeFileSync(
      path.join(lib.path, 'scripts', 'ai-sync.sh'),
      '#!/usr/bin/env bash\necho "boom" 1>&2\nexit 3\n',
    );

    const units = await discoverAiSyncScriptUnits([lib], [], []);
    await expect(runAiSyncScripts(tmp, units, { quiet: true })).rejects.toThrow(/exited with code 3[\s\S]*boom/);
  });
});

