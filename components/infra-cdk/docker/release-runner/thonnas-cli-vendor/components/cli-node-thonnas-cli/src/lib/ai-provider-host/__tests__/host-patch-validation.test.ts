import {
  buildHostPatchValidationPrompt,
  parseHostValidationResponse,
  runHostPatchValidation,
} from '../host-patch-validation';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';

describe('host-patch-validation', () => {
  describe('parseHostValidationResponse', () => {
    it('maps pass status to ok result', () => {
      const result = parseHostValidationResponse(
        JSON.stringify({ status: 'pass', confidence: 0.92, report: 'looks good' }),
      );
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.confidence).toBe(0.92);
      }
    });

    it('maps fail-critical without correctedContent to ok false', () => {
      const result = parseHostValidationResponse(
        JSON.stringify({
          status: 'fail-critical',
          confidence: 0.3,
          report: 'customizations lost',
          issues: ['missing import'],
        }),
      );
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error).toContain('customizations lost');
        expect(result.issues).toEqual(['missing import']);
      }
    });

    it('accepts fail-fixable with correctedContent', () => {
      const result = parseHostValidationResponse(
        JSON.stringify({
          status: 'fail-fixable',
          confidence: 0.8,
          correctedContent: 'fixed\n',
          issues: ['semicolon'],
        }),
      );
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.correctedContent).toBe('fixed\n');
      }
    });

    it('remaps fail-critical with correctedContent to auto-fix ok', () => {
      const fixed =
        "import '../modules/tm-mqtt';\nimport '../modules/tm-user';\nimport '../modules/tm-user-count';\n";
      const result = parseHostValidationResponse(
        JSON.stringify({
          status: 'fail-critical',
          confidence: 1,
          report: 'Removed tm-user import',
          issues: ["Removed '../modules/tm-user' import from original content"],
          correctedContent: fixed,
        }),
      );
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.correctedContent).toBe(fixed);
        expect(result.issues).toEqual([
          "Removed '../modules/tm-user' import from original content",
        ]);
      }
    });
  });

  describe('runHostPatchValidation', () => {
    it('uses runtime.validateMerge when present', async () => {
      const outcome = await runHostPatchValidation({
        projectRoot: '/proj',
        filePath: 'src/a.ts',
        originalContent: 'a',
        patchDiff: 'patch',
        mergedContent: 'merged',
        moduleName: 'tm-x',
        componentName: 'api-nest',
        providerKey: 'mock',
        runtime: {
          defaultModel: 'mock',
          async isAvailable() {
            return true;
          },
          async merge() {
            return { ok: true, mergedContent: 'x' };
          },
          async validateMerge() {
            return { ok: true, confidence: 0.88, issues: ['minor note'] };
          },
        },
        capability: { providers: { models: {}, strategies: {} } },
        manifest: {
          default_model: 'mock-default',
          rules_format: 'prompt-prefix',
          runtime_entry: 'runtime.js',
        },
        rules: { projectRoot: '/proj', rulesFormat: 'prompt-prefix', rulesPaths: [] },
      });
      expect(outcome.success).toBe(true);
      expect(outcome.validated).toBe(true);
      expect(outcome.tier4Confidence).toBe(0.88);
      expect(outcome.validationIssues).toEqual(['minor note']);
    });

    it('returns failure when validateMerge rejects merge', async () => {
      const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'tier4-validate-'));
      try {
        const outcome = await runHostPatchValidation({
          projectRoot,
          filePath: 'src/a.ts',
          originalContent: 'a',
          patchDiff: 'patch',
          mergedContent: 'bad',
          moduleName: 'tm-x',
          componentName: 'api-nest',
          providerKey: 'mock',
          runtime: {
            defaultModel: 'mock',
            async isAvailable() {
              return true;
            },
            async merge() {
              return { ok: true, mergedContent: 'x' };
            },
            async validateMerge() {
              return { ok: false, confidence: 0.1, error: 'critical failure' };
            },
          },
          capability: { providers: { models: {}, strategies: {} } },
          manifest: {
            default_model: 'mock-default',
            rules_format: 'prompt-prefix',
            runtime_entry: 'runtime.js',
          },
          rules: { projectRoot, rulesFormat: 'prompt-prefix', rulesPaths: [] },
        });
        expect(outcome.success).toBe(false);
        expect(outcome.error).toBe('critical failure');
      } finally {
        await fs.remove(projectRoot);
      }
    });

    it('falls through unavailable first model and writes raw response on failure', async () => {
      const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'tier4-fail-'));
      try {
        const probed: string[] = [];
        const outcome = await runHostPatchValidation({
          projectRoot,
          filePath: 'src/installed-modules.ts',
          originalContent: "import './tm-mqtt';\n",
          patchDiff: "+import './tm-user-count';\n",
          mergedContent: "import './tm-user-count';\n",
          moduleName: 'tm-user-count',
          componentName: 'web-angular',
          providerKey: 'mock',
          runtime: {
            defaultModel: 'gemma4:latest',
            async isAvailable(model?: string) {
              if (model) probed.push(model);
              return model !== 'qwen2.5-coder';
            },
            async merge() {
              return { ok: true, mergedContent: 'x' };
            },
            async prompt() {
              return {
                text: JSON.stringify({
                  status: 'fail-critical',
                  confidence: 0.2,
                  report: 'dropped tm-mqtt without a - hunk',
                  issues: ['missing tm-mqtt'],
                }),
              };
            },
          },
          capability: {
            providers: {
              models: {
                'qwen2.5-coder': { cost: 'med', quality: 'high', source: 'local' },
                'gemma4:latest': { cost: 'low', quality: 'med', source: 'local' },
              },
              strategies: {
                'fast-coding': [
                  { model: 'qwen2.5-coder', temperature: 0.1 },
                  { model: 'gemma4:latest', temperature: 0.2 },
                ],
              },
            },
          },
          manifest: {
            default_model: 'gemma4:latest',
            rules_format: 'prompt-prefix',
            runtime_entry: 'runtime.js',
          },
          rules: { projectRoot, rulesFormat: 'prompt-prefix', rulesPaths: [] },
        });
        expect(outcome.success).toBe(false);
        expect(outcome.model).toBe('gemma4:latest');
        expect(probed).toContain('qwen2.5-coder');
        expect(outcome.rawResponse).toContain('fail-critical');
        expect(outcome.debugArtifactPath).toBeTruthy();
        expect(await fs.pathExists(outcome.debugArtifactPath!)).toBe(true);
      } finally {
        await fs.remove(projectRoot);
      }
    });

    it('auto-applies correctedContent when model mislabels repair as fail-critical', async () => {
      const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'tier4-remap-'));
      const corrected =
        "import './tm-mqtt';\nimport './tm-user';\nimport './tm-user-count';\n";
      try {
        const outcome = await runHostPatchValidation({
          projectRoot,
          filePath: 'src/installed-modules.ts',
          originalContent: "import './tm-mqtt';\nimport './tm-user';\n",
          patchDiff: "+import './tm-user-count';\n",
          mergedContent: "import './tm-user-count';\n",
          moduleName: 'tm-user-count',
          componentName: 'web-angular',
          providerKey: 'mock',
          runtime: {
            defaultModel: 'gemma4:latest',
            async isAvailable() {
              return true;
            },
            async merge() {
              return { ok: true, mergedContent: 'x' };
            },
            async prompt() {
              return {
                text: JSON.stringify({
                  status: 'fail-critical',
                  confidence: 1,
                  report: 'dropped pre-existing imports',
                  issues: ['missing tm-mqtt', 'missing tm-user'],
                  correctedContent: corrected,
                }),
              };
            },
          },
          capability: { providers: { models: {}, strategies: {} } },
          manifest: {
            default_model: 'gemma4:latest',
            rules_format: 'prompt-prefix',
            runtime_entry: 'runtime.js',
          },
          rules: { projectRoot, rulesFormat: 'prompt-prefix', rulesPaths: [] },
        });
        expect(outcome.success).toBe(true);
        expect(outcome.validated).toBe(true);
        expect(outcome.mergedContent).toBe(corrected);
      } finally {
        await fs.remove(projectRoot);
      }
    });
  });

  describe('buildHostPatchValidationPrompt', () => {
    it('includes merged content and patch diff', () => {
      const prompt = buildHostPatchValidationPrompt({
        filePath: 'src/app.ts',
        originalContent: 'before',
        patchDiff: '+after',
        mergedContent: 'merged',
      });
      expect(prompt).toContain('merged');
      expect(prompt).toContain('+after');
      expect(prompt).toContain('src/app.ts');
    });

    it('prefers fail-fixable repair for unauthorized drops when a full correction is known', () => {
      const prompt = buildHostPatchValidationPrompt({
        filePath: 'components/web-angular/src/app/bootstrap/installed-modules.ts',
        originalContent:
          "import '../modules/tm-mqtt';\nimport '../modules/tm-user';\n",
        patchDiff:
          "@@\n import '../modules/tm-mqtt';\n+import '../modules/tm-user-count';\n import '../modules/tm-user';\n",
        mergedContent:
          "import '../modules/tm-user-count';\nimport '../modules/tm-user';\n",
      });
      expect(prompt).toMatch(/Prefer repair over hard fail/i);
      expect(prompt).toMatch(/fail-fixable/i);
      expect(prompt).toMatch(/fail-critical/i);
      expect(prompt).toMatch(/Do not return `correctedContent` with `fail-critical`/i);
      expect(prompt).toMatch(/repairable via `fail-fixable`/i);
      expect(prompt).toMatch(/stacked wiring files/i);
      expect(prompt).toMatch(/pre-existing module imports/i);
      expect(prompt).toContain('tm-mqtt');
      expect(prompt).not.toMatch(/status MUST be `fail-critical` \(not `pass`/i);
    });
  });
});

