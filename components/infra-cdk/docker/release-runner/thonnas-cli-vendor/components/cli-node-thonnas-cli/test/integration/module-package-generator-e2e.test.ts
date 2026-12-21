/**
 * ModulePackageGenerator e2e-spec + journeys patch carrying (Phase 6, AC-14.4).
 *
 * Real disposable fixtures, not mocks -- matching this codebase's established
 * `src/lib/journeys/` family convention.
 */

import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { ModulePackageGenerator } from '../../src/lib/module-package-generator';

describe('ModulePackageGenerator — e2e spec + journeys patch carrying', () => {
  let moduleRoot: string;
  let outputDir: string;

  beforeEach(async () => {
    moduleRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'module-package-generator-e2e-'));
    outputDir = await fs.mkdtemp(path.join(os.tmpdir(), 'module-package-generator-out-'));
  });

  afterEach(async () => {
    await fs.remove(moduleRoot);
    await fs.remove(outputDir);
  });

  it('carries both thonnas-journeys.json and its declared journey\'s e2e spec into the packed manifest', async () => {
    await fs.writeJson(path.join(moduleRoot, 'thonnas-journeys.json'), {
      journeys: [
        {
          id: 'tm-fixture.do-the-thing',
          actor: { type: 'person' },
          scope: 'module',
          steps: [{ id: 's1', description: 'do the thing' }],
          use_case_ids: ['DoTheThing'],
          owned_paths: ['components/api-nest/src/index.ts'],
          status: 'active',
        },
      ],
    });
    const e2eSpecPath = path.join(moduleRoot, 'test', 'e2e', 'journeys', 'tm-fixture.do-the-thing.e2e.sh');
    await fs.mkdirp(path.dirname(e2eSpecPath));
    await fs.writeFile(e2eSpecPath, '#!/usr/bin/env bash\nexit 0\n', 'utf8');

    const generator = new ModulePackageGenerator();
    const packageDir = await generator.generatePackage({
      moduleName: 'tm-fixture',
      modulePackageName: '@fixture-scope/tm-fixture',
      moduleVersion: '0.1.0',
      components: [],
      outputDir,
      useAiExtractor: false,
      projectRoot: moduleRoot,
      isNewPackage: true,
    });

    const manifest = await fs.readJson(path.join(packageDir, 'patches', 'manifest.json'));
    const patchTargets = manifest.patches.map((p: { target_path: string; operation: string }) => ({
      target_path: p.target_path,
      operation: p.operation,
    }));

    expect(patchTargets).toContainEqual({ target_path: 'thonnas-journeys.json', operation: 'create' });
    expect(patchTargets).toContainEqual({
      target_path: 'test/e2e/journeys/tm-fixture.do-the-thing.e2e.sh',
      operation: 'create',
    });

    const e2ePatchEntry = manifest.patches.find(
      (p: { target_path: string }) => p.target_path === 'test/e2e/journeys/tm-fixture.do-the-thing.e2e.sh',
    );
    const e2ePatchContent = await fs.readFile(
      path.join(packageDir, 'patches', 'initial', path.basename(e2ePatchEntry.file)),
      'utf8',
    );
    expect(e2ePatchContent).toContain('exit 0');
  });

  it('skips the e2e-spec patch (but still emits the journeys patch) when no spec file exists', async () => {
    await fs.writeJson(path.join(moduleRoot, 'thonnas-journeys.json'), {
      journeys: [
        {
          id: 'tm-fixture.no-spec-yet',
          actor: { type: 'person' },
          scope: 'module',
          steps: [{ id: 's1', description: 'x' }],
          use_case_ids: ['uc'],
          owned_paths: ['components/api-nest/src/index.ts'],
          status: 'draft',
        },
      ],
    });

    const generator = new ModulePackageGenerator();
    const packageDir = await generator.generatePackage({
      moduleName: 'tm-fixture',
      modulePackageName: '@fixture-scope/tm-fixture',
      moduleVersion: '0.1.0',
      components: [],
      outputDir,
      useAiExtractor: false,
      projectRoot: moduleRoot,
      isNewPackage: true,
    });

    const manifest = await fs.readJson(path.join(packageDir, 'patches', 'manifest.json'));
    const targets = manifest.patches.map((p: { target_path: string }) => p.target_path);
    expect(targets).toContain('thonnas-journeys.json');
    expect(targets.some((t: string) => t.includes('e2e'))).toBe(false);
  });
});

