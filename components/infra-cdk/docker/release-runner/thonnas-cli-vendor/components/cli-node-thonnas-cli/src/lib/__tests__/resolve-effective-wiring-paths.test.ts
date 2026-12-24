import * as path from 'path';
import * as fs from 'fs-extra';
import {
  isNonWiringDenylisted,
  isWiringPath,
  matchGlobPattern,
  normalizeComponentRelativePath,
  resolveEffectiveWiringPaths,
} from '../resolve-effective-wiring-paths';

describe('resolveEffectiveWiringPaths', () => {
  const fixtureRoot = path.join(__dirname, 'fixtures', 'api-go-wiring');

  it('includes wiring_file and wiring_globs for api-go fixture', async () => {
    const resolution = await resolveEffectiveWiringPaths(fixtureRoot, {
      module_path: 'internal/modules/',
      wiring_file: 'internal/app/modules.go',
      wiring_globs: [
        'internal/app/modules.go',
        'internal/common/thonnas/imports_wiring.go',
      ],
    });

    expect(resolution.wiringPaths).toEqual(
      expect.arrayContaining([
        'internal/app/modules.go',
        'internal/common/thonnas/imports_wiring.go',
      ]),
    );
    expect(resolution.usedDefaultGlobs).toBe(false);
    expect(resolution.wiringGlobs).toEqual(
      expect.arrayContaining([
        'internal/app/modules.go',
        'internal/common/thonnas/imports_wiring.go',
      ]),
    );
  });

  it('applies default globs when wiring_globs is absent', async () => {
    const tempDir = path.join(__dirname, 'tmp-default-globs');
    await fs.remove(tempDir);
    await fs.ensureDir(path.join(tempDir, 'internal', 'app'));
    await fs.ensureDir(path.join(tempDir, 'internal', 'common', 'thonnas'));
    await fs.writeFile(path.join(tempDir, 'internal', 'common', 'thonnas', 'imports_wiring.go'), 'package thonnas\n');
    await fs.writeFile(path.join(tempDir, 'internal', 'app', 'modules.go'), 'package app\n');

    const resolution = await resolveEffectiveWiringPaths(tempDir, {
      module_path: 'internal/modules/',
      wiring_file: 'internal/app/modules.go',
    });

    expect(resolution.usedDefaultGlobs).toBe(true);
    expect(resolution.wiringPaths).toEqual(
      expect.arrayContaining([
        'internal/app/modules.go',
        'internal/common/thonnas/imports_wiring.go',
      ]),
    );
    await fs.remove(tempDir);
  });

  it('treats denylisted and module-owned paths as non-wiring', async () => {
    const resolution = await resolveEffectiveWiringPaths(fixtureRoot, {
      module_path: 'internal/modules/',
      wiring_file: 'internal/app/modules.go',
      wiring_globs: ['internal/app/modules.go', 'internal/common/thonnas/imports_wiring.go'],
    });

    expect(isNonWiringDenylisted('scripts/env-layer-generator.go')).toBe(true);
    expect(isNonWiringDenylisted('internal/common/thonnas/metrics/wiring_hook.go')).toBe(true);
    expect(
      isWiringPath(resolution, 'internal/modules/tm-user/module.go'),
    ).toBe(false);
    expect(isWiringPath(resolution, 'internal/app/modules.go')).toBe(true);
  });

  it('matches wiring_file only metadata against fixture tree', async () => {
    const resolution = await resolveEffectiveWiringPaths(fixtureRoot, {
      module_path: 'internal/modules/',
      wiring_file: 'internal/app/modules.go',
    });

    expect(resolution.wiringPaths).toContain('internal/app/modules.go');
    expect(resolution.usedDefaultGlobs).toBe(true);
  });

  it('normalizes paths with forward slashes', () => {
    expect(normalizeComponentRelativePath('internal\\app\\modules.go')).toBe('internal/app/modules.go');
    expect(matchGlobPattern('scripts/env-layer-generator.*', 'scripts/env-layer-generator.go')).toBe(true);
  });
});

