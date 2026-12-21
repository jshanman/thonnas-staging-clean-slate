import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { checkPackageDocs, formatPackageDocsError } from '../package-docs-validator';

describe('checkPackageDocs', () => {
  let packageRoot: string;

  beforeEach(async () => {
    packageRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'package-docs-validator-'));
  });

  afterEach(async () => {
    await fs.remove(packageRoot);
  });

  it('is valid when both docs files exist for the given version', async () => {
    await fs.outputFile(path.join(packageRoot, 'docs', 'package-overview.md'), 'overview\n');
    await fs.outputFile(path.join(packageRoot, 'docs', 'changelog.1.0.0.md'), 'changelog\n');

    const result = await checkPackageDocs(packageRoot, '1.0.0');

    expect(result).toEqual({ valid: true, missing: [] });
  });

  it('rejects when neither overview file is present', async () => {
    await fs.outputFile(path.join(packageRoot, 'docs', 'changelog.1.0.0.md'), 'changelog\n');

    const result = await checkPackageDocs(packageRoot, '1.0.0');

    expect(result.valid).toBe(false);
    expect(result.missing).toEqual(['docs/package-overview.md']);
  });

  it('reports both files missing', async () => {
    const result = await checkPackageDocs(packageRoot, '1.0.0');

    expect(result.valid).toBe(false);
    expect(result.missing).toEqual(['docs/package-overview.md', 'docs/changelog.1.0.0.md']);
  });

  it('is version-specific -- a changelog for a different version does not satisfy the check', async () => {
    await fs.outputFile(path.join(packageRoot, 'docs', 'package-overview.md'), 'overview\n');
    await fs.outputFile(path.join(packageRoot, 'docs', 'changelog.0.9.0.md'), 'old changelog\n');

    const result = await checkPackageDocs(packageRoot, '1.0.0');

    expect(result.valid).toBe(false);
    expect(result.missing).toEqual(['docs/changelog.1.0.0.md']);
  });
});

describe('formatPackageDocsError', () => {
  it('names every missing file and explains what each one is for', () => {
    const message = formatPackageDocsError(['docs/package-overview.md', 'docs/changelog.1.0.0.md']);

    expect(message).toContain('docs/package-overview.md');
    expect(message).toContain('docs/changelog.1.0.0.md');
    expect(message).toMatch(/purpose\/value\/features/);
    expect(message).toMatch(/what changed/);
  });
});

