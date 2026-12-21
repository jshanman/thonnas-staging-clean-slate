/**
 * Unit tests for PackageValidator's package-docs rule
 *
 * Uses temp component fixtures so tests do not depend on monorepo components already
 * shipping docs/package-overview.md / docs/changelog.<version>.md.
 */

import { PackageValidator } from '../../src/lib/package-validator';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';

describe('PackageValidator - Marketplace Docs Validation', () => {
  let validator: PackageValidator;

  beforeEach(() => {
    validator = new PackageValidator();
  });

  async function writeComponent(opts: {
    version?: string;
    withOverview?: boolean;
    withChangelog?: boolean;
  }): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pkgval-package-docs-'));
    const version = opts.version ?? '1.0.0';
    await fs.writeJson(
      path.join(dir, 'thonnas-package.json'),
      {
        name: '@thonnas/fixture-package-docs',
        version,
        thonnas: { package_type: 'component' },
      },
      { spaces: 2 },
    );
    if (opts.withOverview) {
      await fs.outputFile(path.join(dir, 'docs', 'package-overview.md'), 'Overview of the fixture.\n');
    }
    if (opts.withChangelog) {
      await fs.outputFile(path.join(dir, 'docs', `changelog.${version}.md`), '## ' + version + '\n- Initial\n');
    }
    return dir;
  }

  it('passes when both docs/package-overview.md and docs/changelog.<version>.md exist', async () => {
    const dir = await writeComponent({ withOverview: true, withChangelog: true });
    const result = await validator.validate(dir);

    const packageDocsErrors = result.errors.filter((e) => e.rule === 'package-docs');
    expect(packageDocsErrors).toHaveLength(0);
  });

  it('fails when docs/package-overview.md is missing', async () => {
    const dir = await writeComponent({ withOverview: false, withChangelog: true });
    const result = await validator.validate(dir);

    const packageDocsErrors = result.errors.filter((e) => e.rule === 'package-docs');
    expect(packageDocsErrors).toHaveLength(1);
    expect(packageDocsErrors[0].message).toContain('Missing required package doc(s): docs/package-overview.md.');
  });

  it('fails when docs/changelog.<version>.md is missing', async () => {
    const dir = await writeComponent({ version: '2.3.0', withOverview: true, withChangelog: false });
    const result = await validator.validate(dir);

    const packageDocsErrors = result.errors.filter((e) => e.rule === 'package-docs');
    expect(packageDocsErrors).toHaveLength(1);
    expect(packageDocsErrors[0].message).toContain('docs/changelog.2.3.0.md');
  });

  it('fails and names both files when neither exists', async () => {
    const dir = await writeComponent({ withOverview: false, withChangelog: false });
    const result = await validator.validate(dir);

    const packageDocsErrors = result.errors.filter((e) => e.rule === 'package-docs');
    expect(packageDocsErrors).toHaveLength(1);
    expect(packageDocsErrors[0].message).toContain('docs/package-overview.md');
    expect(packageDocsErrors[0].message).toContain('docs/changelog.1.0.0.md');
  });

  it('is a no-op (no package-docs error) when thonnas-package.json itself is missing', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pkgval-package-docs-no-manifest-'));
    const result = await validator.validate(dir);

    const packageDocsErrors = result.errors.filter((e) => e.rule === 'package-docs');
    expect(packageDocsErrors).toHaveLength(0);
    // @intent Rule 1 (thonnas-package-json) is the one that should report this, not us.
    expect(result.errors.some((e) => e.rule === 'thonnas-package-json')).toBe(true);
  });
});

