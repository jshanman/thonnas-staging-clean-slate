import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { resolveThonnasLibRequest } from '../thonnas-lib-resolve';
import {
  MOCK_CORE_KEY,
  MOCK_CORE_NAME,
  MOCK_PROVIDER_KEY,
  writeMockCorePackage,
  writeMockProviderPackage,
} from '../../../../test/helpers/mock-lib-graph';

const SMOKE = path.join(__dirname, 'fixtures', 'ai-lib-resolve.smoke.cjs');

describe('thonnas-lib-resolve', () => {
  let libsDir: string;

  beforeEach(async () => {
    libsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-resolve-'));
    await writeMockCorePackage(path.join(libsDir, MOCK_CORE_KEY));
  });

  afterEach(async () => {
    await fs.remove(libsDir);
  });

  it('resolves bare @thonnas package to package.json main', () => {
    const resolved = resolveThonnasLibRequest(libsDir, MOCK_CORE_NAME);
    expect(resolved).toBe(path.join(libsDir, MOCK_CORE_KEY, 'dist', 'index.js'));
  });

  it('returns undefined when sibling lib is missing', () => {
    expect(resolveThonnasLibRequest(libsDir, '@thonnas/missing-lib')).toBeUndefined();
  });

  it('child-process smoke resolves @thonnas/* and does not leave nested node_modules', async () => {
    await writeMockProviderPackage(path.join(libsDir, MOCK_PROVIDER_KEY));

    const result = spawnSync(process.execPath, [SMOKE, libsDir, MOCK_PROVIDER_KEY], {
      encoding: 'utf8',
    });
    expect(result.stderr || '').not.toMatch(/Cannot find module '@thonnas\/mock-core'/);
    expect(result.status).toBe(0);
    expect(
      fs.existsSync(path.join(libsDir, MOCK_PROVIDER_KEY, 'node_modules', '@thonnas', 'mock-core')),
    ).toBe(false);
  });
});

