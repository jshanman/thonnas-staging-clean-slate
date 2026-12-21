import * as path from 'path';
import {
  findContaminationMatchesInCode,
  scanModuleContamination,
} from '../scan-module-contamination';
import { resolveEffectiveWiringPaths } from '../resolve-effective-wiring-paths';

describe('scanModuleContamination', () => {
  const fixtureRoot = path.join(__dirname, 'fixtures', 'api-go-wiring');

  async function loadResolution() {
    return resolveEffectiveWiringPaths(fixtureRoot, {
      module_path: 'internal/modules/',
      wiring_file: 'internal/app/modules.go',
      wiring_globs: [
        'internal/app/modules.go',
        'internal/common/thonnas/imports_wiring.go',
      ],
    });
  }

  it('does not hit env-layer-generator when tm-* appears only in comments', async () => {
    const resolution = await loadResolution();
    const hits = await scanModuleContamination({
      componentRoot: fixtureRoot,
      modulePath: 'internal/modules/',
      wiringResolution: resolution,
      requireCleanWiring: false,
    });

    expect(hits.some((hit) => hit.relativePath.includes('env-layer-generator'))).toBe(false);
  });

  it('does not hit wiring files when requireCleanWiring is false', async () => {
    const resolution = await loadResolution();
    const hits = await scanModuleContamination({
      componentRoot: fixtureRoot,
      modulePath: 'internal/modules/',
      wiringResolution: resolution,
      requireCleanWiring: false,
    });

    expect(hits.some((hit) => hit.relativePath === 'internal/app/modules.go')).toBe(false);
    expect(hits.some((hit) => hit.relativePath.includes('imports_wiring.go'))).toBe(false);
  });

  it('hits non-wiring aggregate-configs.go containing tm-* code', async () => {
    const resolution = await loadResolution();
    const hits = await scanModuleContamination({
      componentRoot: fixtureRoot,
      modulePath: 'internal/modules/',
      wiringResolution: resolution,
      requireCleanWiring: false,
    });

    expect(hits).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          relativePath: 'scripts/aggregate-configs.go',
          reason: 'non-wiring',
        }),
      ]),
    );
  });

  it('does not hit wiring_hook.go with comment-only tm-* references', async () => {
    const resolution = await loadResolution();
    const hits = await scanModuleContamination({
      componentRoot: fixtureRoot,
      modulePath: 'internal/modules/',
      wiringResolution: resolution,
      requireCleanWiring: false,
    });

    expect(hits.some((hit) => hit.relativePath.includes('wiring_hook.go'))).toBe(false);
  });

  it('uses bounded tm-* matching (tm-user vs tm-user-count)', () => {
    const countMatches = findContaminationMatchesInCode('import "example/internal/modules/tm-user-count"');
    expect(countMatches.some((match) => match.match === 'tm-user')).toBe(false);
    expect(countMatches.some((match) => match.match.includes('tm-user-count'))).toBe(true);

    const userMatches = findContaminationMatchesInCode('import "example/internal/modules/tm-user"');
    expect(userMatches.some((match) => match.match === 'tm-user' || match.match.includes('tm-user'))).toBe(true);
  });

  it('flags wiring files when requireCleanWiring is true', async () => {
    const resolution = await loadResolution();
    const hits = await scanModuleContamination({
      componentRoot: fixtureRoot,
      modulePath: 'internal/modules/',
      wiringResolution: resolution,
      requireCleanWiring: true,
    });

    expect(hits.some((hit) => hit.reason === 'post-strip-wiring-not-clean')).toBe(true);
  });

  it('hits env-layer-generator when tm-* appears in executable code', async () => {
    const tempRoot = path.join(__dirname, 'tmp-contaminated-env-layer');
    await fsExtraRemove(tempRoot);
    await fsExtraCopy(fixtureRoot, tempRoot);
    await fsExtraWrite(
      path.join(tempRoot, 'scripts', 'env-layer-generator.go'),
      'package main\nimport "example/internal/modules/tm-user"\nfunc main() {}\n',
    );

    const resolution = await resolveEffectiveWiringPaths(tempRoot, {
      module_path: 'internal/modules/',
      wiring_file: 'internal/app/modules.go',
      wiring_globs: [
        'internal/app/modules.go',
        'internal/common/thonnas/imports_wiring.go',
      ],
    });
    const hits = await scanModuleContamination({
      componentRoot: tempRoot,
      modulePath: 'internal/modules/',
      wiringResolution: resolution,
      requireCleanWiring: false,
    });

    expect(hits.some((hit) => hit.relativePath.includes('env-layer-generator'))).toBe(true);
    await fsExtraRemove(tempRoot);
  });
});

async function fsExtraRemove(dir: string): Promise<void> {
  const fs = await import('fs-extra');
  await fs.remove(dir);
}

async function fsExtraCopy(src: string, dest: string): Promise<void> {
  const fs = await import('fs-extra');
  await fs.copy(src, dest);
}

async function fsExtraWrite(file: string, content: string): Promise<void> {
  const fs = await import('fs-extra');
  await fs.writeFile(file, content, 'utf8');
}

