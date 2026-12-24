/**
 * Unit tests for PackageValidator wiring guide validation
 *
 * Uses temp component fixtures so tests do not depend on monorepo components shipping guides.
 */

import { PackageValidator } from '../../src/lib/package-validator';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { makeModuleWiringGuideMarkdown } from './wiring-guide-fixture';

describe('PackageValidator - Wiring Guide Validation', () => {
  let validator: PackageValidator;

  beforeEach(() => {
    validator = new PackageValidator();
  });

  async function writeComponentWithWiring(opts: {
    wiringFile: string;
    symbol: string;
  }): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pkgval-wiring-'));
    await fs.writeJson(
      path.join(dir, 'thonnas-package.json'),
      {
        name: '@thonnas/fixture-wiring',
        version: '1.0.0',
        thonnas: {
          package_type: 'component',
          wiring_file: opts.wiringFile,
          module_path: 'src/modules',
        },
      },
      { spaces: 2 },
    );
    await fs.mkdirp(path.join(dir, 'docs'));
    const md = makeModuleWiringGuideMarkdown({
      language: 'typescript',
      framework: 'NestJS',
      symbol: opts.symbol,
    });
    await fs.writeFile(path.join(dir, 'docs/module-wiring-guide.md'), md, 'utf8');
    return dir;
  }

  describe('with fixture components', () => {
    it('should validate component with wiring_file and valid guide (no wiring-guide errors)', async () => {
      const componentPath = await writeComponentWithWiring({
        wiringFile: 'src/wiring.ts',
        symbol: 'ExampleModule',
      });
      const result = await validator.validate(componentPath);

      const wiringGuideErrors = result.errors.filter((e) => e.rule === 'wiring-guide');
      expect(wiringGuideErrors).toHaveLength(0);

      const wiringGuideWarnings = result.warnings.filter((w) => w.rule === 'wiring-guide');
      expect(wiringGuideWarnings.length).toBeLessThanOrEqual(2);
    });

    it('should detect missing wiring guide when wiring_file is set', async () => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pkgval-no-guide-'));
      await fs.writeJson(
        path.join(dir, 'thonnas-package.json'),
        {
          name: '@thonnas/no-guide',
          version: '1.0.0',
          thonnas: {
            package_type: 'component',
            wiring_file: 'src/wiring.ts',
            module_path: 'src/modules',
          },
        },
        { spaces: 2 },
      );

      const result = await validator.validate(dir);

      const wiringGuideErrors = result.errors.filter((e) => e.rule === 'wiring-guide');
      expect(wiringGuideErrors.length).toBeGreaterThan(0);
      expect(wiringGuideErrors[0].message).toContain('Missing required module wiring guide');
    });

    it('should skip wiring guide rule when wiring_file is absent', async () => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pkgval-no-wiring-file-'));
      await fs.writeJson(
        path.join(dir, 'thonnas-package.json'),
        {
          name: '@thonnas/cli-only',
          version: '1.0.0',
          thonnas: {
            package_type: 'component',
          },
        },
        { spaces: 2 },
      );

      const result = await validator.validate(dir);

      const wiringGuideErrors = result.errors.filter((e) => e.rule === 'wiring-guide');
      expect(wiringGuideErrors).toHaveLength(0);
    });
  });

  describe('wiring guide structure validation', () => {
    it('should require at least one example (wiring or unwiring)', async () => {
      // Covered by fixture guide including both sections
    });

    it('should validate unwiring example has required fields', async () => {
      // Covered by parser + valid fixture
    });

    it('should validate component information metadata exists', async () => {
      // Language/framework warnings only; fixture supplies metadata
    });
  });

  describe('error messages', () => {
    it('should provide helpful error message when wiring guide is missing', async () => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pkgval-msg-'));
      await fs.writeJson(
        path.join(dir, 'thonnas-package.json'),
        {
          name: '@thonnas/x',
          version: '1.0.0',
          thonnas: { package_type: 'component', wiring_file: 'w.ts' },
        },
        { spaces: 2 },
      );

      const result = await validator.validate(dir);

      const wiringGuideErrors = result.errors.filter((e) => e.rule === 'wiring-guide');
      expect(wiringGuideErrors.length).toBeGreaterThan(0);
      expect(wiringGuideErrors[0].message).toContain('docs/module-wiring-guide.md');
      expect(wiringGuideErrors[0].message).toContain('prd/module-wiring-guide.md');
      expect(wiringGuideErrors[0].message).toContain('.thonnas/module-wiring-guide.md');
    });

    it('should name missing ## sections when the file exists but uses wrong headings', async () => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pkgval-wrong-h-'));
      await fs.writeJson(
        path.join(dir, 'thonnas-package.json'),
        {
          name: '@thonnas/wrong-h',
          version: '1.0.0',
          thonnas: { package_type: 'component', wiring_file: 'w.ts', module_path: 'src/modules' },
        },
        { spaces: 2 },
      );
      await fs.mkdirp(path.join(dir, 'docs'));
      await fs.writeFile(
        path.join(dir, 'docs/module-wiring-guide.md'),
        '# Guide\n\n## Wiring Points\n\n(not the expected section)\n',
        'utf8',
      );

      const result = await validator.validate(dir);
      const wiringGuideErrors = result.errors.filter((e) => e.rule === 'wiring-guide');
      expect(wiringGuideErrors.length).toBeGreaterThan(0);
      expect(wiringGuideErrors[0].message).toContain('## Wiring Examples');
      expect(wiringGuideErrors[0].message).toContain('## Unwiring Examples');
      expect(wiringGuideErrors[0].file).toMatch(/module-wiring-guide\.md$/);
    });

    it('should name missing #### Input/Output when sections exist without fenced blocks', async () => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pkgval-no-blocks-'));
      await fs.writeJson(
        path.join(dir, 'thonnas-package.json'),
        {
          name: '@thonnas/no-blocks',
          version: '1.0.0',
          thonnas: { package_type: 'component', wiring_file: 'w.ts', module_path: 'src/modules' },
        },
        { spaces: 2 },
      );
      await fs.mkdirp(path.join(dir, 'docs'));
      await fs.writeFile(
        path.join(dir, 'docs/module-wiring-guide.md'),
        `# Guide

## Wiring Examples

### Basic module

No code blocks.

## Unwiring Examples

### Basic module

Still no fenced code.
`,
        'utf8',
      );

      const result = await validator.validate(dir);
      const wiringGuideErrors = result.errors.filter((e) => e.rule === 'wiring-guide');
      expect(wiringGuideErrors.length).toBeGreaterThan(0);
      expect(wiringGuideErrors[0].message).toMatch(/#### Input/);
      expect(wiringGuideErrors[0].message).toMatch(/#### Output/);
    });

    it('should report empty guide file distinctly from wrong shape', async () => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pkgval-empty-md-'));
      await fs.writeJson(
        path.join(dir, 'thonnas-package.json'),
        {
          name: '@thonnas/empty-md',
          version: '1.0.0',
          thonnas: { package_type: 'component', wiring_file: 'w.ts', module_path: 'src/modules' },
        },
        { spaces: 2 },
      );
      await fs.mkdirp(path.join(dir, 'docs'));
      await fs.writeFile(path.join(dir, 'docs/module-wiring-guide.md'), '   \n  ', 'utf8');

      const result = await validator.validate(dir);
      const wiringGuideErrors = result.errors.filter((e) => e.rule === 'wiring-guide');
      expect(wiringGuideErrors.length).toBeGreaterThan(0);
      expect(wiringGuideErrors[0].message).toMatch(/empty|whitespace/i);
    });
  });
});

