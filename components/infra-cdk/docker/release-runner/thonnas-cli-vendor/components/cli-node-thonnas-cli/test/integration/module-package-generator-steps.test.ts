/**
 * FEAT-015 AC-1.6: the journeys patch carried by ModulePackageGenerator keeps step use_case_ids and the
 * use_cases map (the raw file is copied, not re-serialized from a narrowed shape).
 */

import { ModulePackageGenerator } from '../../src/lib/module-package-generator';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';

jest.setTimeout(60000);

describe('ModulePackageGenerator - journeys patch keeps FEAT-015 fields', () => {
  let moduleRoot: string;
  let outputDir: string;

  beforeEach(async () => {
    moduleRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'module-package-generator-steps-'));
    outputDir = await fs.mkdtemp(path.join(os.tmpdir(), 'module-package-generator-steps-out-'));
  });

  afterEach(async () => {
    await fs.remove(moduleRoot);
    await fs.remove(outputDir);
  });

  it('retains step use_case_ids and use_cases in the packed thonnas-journeys.json', async () => {
    const journeysFile = {
      journeys: [
        {
          id: 'tm-fixture.do-the-thing',
          actor: { type: 'person' },
          scope: 'module',
          steps: [{ id: 's1', description: 'do the thing', use_case_ids: ['DoTheThing'] }],
          use_case_ids: ['DoTheThing'],
          owned_paths: ['components/api-nest/src/index.ts'],
          status: 'active',
        },
      ],
      use_cases: { DoTheThing: { domain: 'ecommerce' } },
    };
    await fs.writeJson(path.join(moduleRoot, 'thonnas-journeys.json'), journeysFile);

    const packageDir = await new ModulePackageGenerator().generatePackage({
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
    const entry = manifest.patches.find((p: { target_path: string }) => p.target_path === 'thonnas-journeys.json');
    expect(entry).toBeDefined();
    // the patch is a git-style diff of the raw file; its added lines must carry the FEAT-015 keys verbatim
    const patch = await fs.readFile(path.join(packageDir, 'patches', 'initial', path.basename(entry.file)), 'utf8');
    expect(patch).toContain('"use_case_ids":["DoTheThing"]');
    expect(patch).toContain('"use_cases":{"DoTheThing":{"domain":"ecommerce"}}');
  });
});

