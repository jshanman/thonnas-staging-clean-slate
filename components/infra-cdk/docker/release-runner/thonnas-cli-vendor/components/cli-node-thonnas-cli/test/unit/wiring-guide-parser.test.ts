import { describe, it, expect } from '@jest/globals';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { CLI_CONFIG } from '../../src/lib/config';
import { WiringGuideParser } from '../../src/lib/wiring-guide-parser';
import { makeModuleWiringGuideMarkdown } from './wiring-guide-fixture';

describe('WiringGuideParser', () => {
  describe('parse() from fixture markdown', () => {
    it('parses typescript / Nest-style metadata and wiring + unwiring examples', () => {
      const md = makeModuleWiringGuideMarkdown({
        language: 'typescript',
        framework: 'NestJS',
        symbol: 'ExampleModule',
      });
      const guide = WiringGuideParser.parse(md, 'api-nest');

      expect(guide.hasGuide).toBe(true);
      expect(guide.componentKey).toBe('api-nest');
      expect(guide.language).toBe('typescript');
      expect(guide.framework).toBe('NestJS');

      expect(guide.unwiringExample).toBeDefined();
      expect(guide.unwiringExample!.inputCode).toContain('ExampleModule');
      expect(guide.unwiringExample!.outputCode).not.toContain('ExampleModule');
      expect(guide.unwiringExample!.symbols).toContain('ExampleModule');
      expect(guide.unwiringExample!.explanation).toContain('Removed');

      expect(guide.wiringExample).toBeDefined();
      expect(guide.wiringExample!.inputCode).not.toContain('ExampleModule');
      expect(guide.wiringExample!.outputCode).toContain('ExampleModule');
      expect(guide.wiringExample!.symbols).toContain('ExampleModule');
      expect(guide.wiringExample!.explanation).toContain('Added');
    });

    it('parses go metadata and unwiring example', () => {
      const md = makeModuleWiringGuideMarkdown({
        language: 'go',
        framework: 'Gin',
        symbol: 'tmexample',
      });
      const guide = WiringGuideParser.parse(md, 'api-go');

      expect(guide.hasGuide).toBe(true);
      expect(guide.language).toBe('go');
      expect(guide.unwiringExample).toBeDefined();
      expect(guide.unwiringExample!.inputCode).toContain('tmexample');
      expect(guide.unwiringExample!.outputCode).not.toContain('tmexample');
      expect(guide.unwiringExample!.symbols).toContain('tmexample');
    });

    it('parses Angular-style metadata', () => {
      const md = makeModuleWiringGuideMarkdown({
        language: 'typescript',
        framework: 'Angular',
        symbol: 'exampleInterceptor',
      });
      const guide = WiringGuideParser.parse(md, 'web-angular');

      expect(guide.hasGuide).toBe(true);
      expect(guide.framework).toBe('Angular');
      expect(guide.unwiringExample!.inputCode).toContain('exampleInterceptor');
      expect(guide.unwiringExample!.outputCode).not.toContain('exampleInterceptor');
      expect(guide.unwiringExample!.symbols).toContain('exampleInterceptor');
    });

    it('parses dart / Flutter metadata', () => {
      const md = makeModuleWiringGuideMarkdown({
        language: 'dart',
        framework: 'Flutter',
        symbol: 'ExampleModule',
      });
      const guide = WiringGuideParser.parse(md, 'mobile-flutter');

      expect(guide.hasGuide).toBe(true);
      expect(guide.language).toBe('dart');
      expect(guide.framework).toBe('Flutter');
      expect(guide.unwiringExample!.inputCode).toContain('ExampleModule');
      expect(guide.unwiringExample!.outputCode).not.toContain('ExampleModule');
      expect(guide.unwiringExample!.symbols).toContain('ExampleModule');
    });
  });

  describe('loadGuide()', () => {
    it('reads docs/module-wiring-guide.md from a component directory', async () => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wiring-load-'));
      const md = makeModuleWiringGuideMarkdown({
        language: 'typescript',
        framework: 'NestJS',
        symbol: 'ExampleModule',
      });
      await fs.mkdirp(path.join(dir, 'docs'));
      await fs.writeFile(path.join(dir, 'docs/module-wiring-guide.md'), md, 'utf8');

      const guide = await WiringGuideParser.loadGuide(dir, 'tmp-component');
      expect(guide).not.toBeNull();
      expect(guide!.hasGuide).toBe(true);
      expect(guide!.componentKey).toBe('tmp-component');
    });
  });

  describe('explainWhyNotParseable()', () => {
    it('returns no reasons when the fixture parses successfully', () => {
      const md = makeModuleWiringGuideMarkdown({
        language: 'typescript',
        framework: 'NestJS',
        symbol: 'ExampleModule',
      });
      expect(WiringGuideParser.explainWhyNotParseable(md)).toEqual([]);
    });

    it('reports empty file', () => {
      const reasons = WiringGuideParser.explainWhyNotParseable('   \n');
      expect(reasons.length).toBe(1);
      expect(reasons[0]).toMatch(/empty|whitespace/i);
    });

    it('names missing ## Wiring Examples and ## Unwiring when only wrong top-level sections exist', () => {
      const md = `# Guide

## Wiring Points

Nothing here.
`;
      const reasons = WiringGuideParser.explainWhyNotParseable(md);
      expect(reasons.length).toBe(1);
      expect(reasons[0]).toContain(CLI_CONFIG.WIRING_GUIDE_SECTIONS.WIRING);
      expect(reasons[0]).toContain(CLI_CONFIG.WIRING_GUIDE_SECTIONS.UNWIRING);
      expect(reasons[0]).toContain('wiring-guide-fixture');
    });

    it('returns no reasons when unwiring example alone is complete (wiring section may be incomplete)', () => {
      const badWiring = `# Guide

## Wiring Examples

### Basic module

Some prose only.

## Unwiring Examples

### Basic module

#### Input

\`\`\`txt
in
\`\`\`

#### Output

\`\`\`txt
out
\`\`\`

#### Symbols

- X

#### What Changed

ok
`;
      expect(WiringGuideParser.parse(badWiring, 'x').hasGuide).toBe(true);
      expect(WiringGuideParser.explainWhyNotParseable(badWiring)).toEqual([]);
    });

    it('names missing #### Input and #### Output when neither section has valid blocks', () => {
      const md = `# Guide

## Wiring Examples

### Basic module

No fenced blocks here.

## Unwiring Examples

### Basic module

Also no code.
`;
      expect(WiringGuideParser.parse(md, 'x').hasGuide).toBe(false);
      const reasons = WiringGuideParser.explainWhyNotParseable(md);
      expect(reasons.length).toBeGreaterThanOrEqual(1);
      expect(reasons.join(' ')).toMatch(/#### Input/);
      expect(reasons.join(' ')).toMatch(/#### Output/);
      expect(reasons.join(' ')).toContain(CLI_CONFIG.WIRING_GUIDE_SECTIONS.WIRING);
      expect(reasons.join(' ')).toContain(CLI_CONFIG.WIRING_GUIDE_SECTIONS.UNWIRING);
    });
  });

  describe('parser edge cases', () => {
    it('should return null for non-existent component path', async () => {
      const componentPath = path.join(os.tmpdir(), 'no-such-wiring-component-xyz');
      const guide = await WiringGuideParser.loadGuide(componentPath, 'non-existent');

      expect(guide).toBeNull();
    });

    it('should return null when directory exists but has no wiring guide', async () => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wiring-empty-'));
      const guide = await WiringGuideParser.loadGuide(dir, 'empty');

      expect(guide).toBeNull();
    });
  });
});

