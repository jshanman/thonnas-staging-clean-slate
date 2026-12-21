'use strict';

/**
 * Mock ai-provider runtime that simulates verify fail → pass on retry for app.module wiring.
 */

// @intent Produce lint-failing merge first; clean merge when verify failure is in intent
function mergeAppModule(current, patchDiff, intent) {
  const retrying = typeof intent === 'string' && intent.includes('Verify failure');
  const wantsUserCount =
    patchDiff.includes('TmUserCountModule') || patchDiff.includes('tm-user-count');

  if (!wantsUserCount) {
    return `${current}\n<<<MOCK-VERIFY-MERGE>>>\n${patchDiff}`;
  }

  if (retrying) {
    return `import { Module } from '@nestjs/common';
import { TmUserModule } from './modules/tm-user/tm-user.module';
import { TmSignozModule } from './modules/tm-signoz/tm-signoz.module';
import { TmUserCountModule } from './modules/tm-user-count/tm-user-count.module';

@Module({
  imports: [
    TmUserModule,
    TmUserCountModule,
    TmSignozModule,
  ],
})
export class AppModule {}
`;
  }

  return `import { Module } from '@nestjs/common';
import { TmUserModule } from './modules/tm-user/tm-user.module';
import { TmSignozModule } from './modules/tm-signoz/tm-signoz.module';
import { TmUserCountModule } from './modules/tm-user-count/tm-user-count.module';

@Module({
  imports: [
    TmUserModule,
    TmUserCountModule,
    TmSignozModule,
  ],
})
// LINT_FAIL_MARKER — first merge attempt intentionally fails verify
export class AppModule {}
`;
}

function createMockVerifyRuntime(opts) {
  const options = opts || {};
  const defaultModel = options.model || 'mock-verify';

  return {
    defaultModel,
    async isAvailable() {
      return true;
    },
    async merge(req) {
      const model = req && req.model ? req.model : defaultModel;
      const current = req && typeof req.currentFileContent === 'string' ? req.currentFileContent : '';
      const patch = req && typeof req.patchDiff === 'string' ? req.patchDiff : '';
      const intent = req && typeof req.intent === 'string' ? req.intent : '';
      const isAppModule =
        current.includes('export class AppModule') || patch.includes('app.module.ts');

      const mergedContent = isAppModule
        ? mergeAppModule(current, patch, intent)
        : `${current}\n<<<MOCK-VERIFY-MERGE model=${model}>>>\n${patch}`;

      return { ok: true, mergedContent };
    },
    async prompt(req) {
      const model = req && req.model ? req.model : defaultModel;
      const text = req && typeof req.prompt === 'string' ? req.prompt : '';
      return { text: `MOCK-VERIFY[${model}]: ${text}` };
    },
    async validateMerge(req) {
      const merged =
        req && typeof req.mergedContent === 'string' ? req.mergedContent : '';
      if (merged.includes('VALIDATION_FAIL_MARKER')) {
        return {
          ok: false,
          confidence: 0.2,
          error: 'Mock validation rejected merge',
          issues: ['VALIDATION_FAIL_MARKER present'],
        };
      }
      return { ok: true, confidence: 0.95 };
    },
  };
}

module.exports = createMockVerifyRuntime;
module.exports.default = createMockVerifyRuntime;

