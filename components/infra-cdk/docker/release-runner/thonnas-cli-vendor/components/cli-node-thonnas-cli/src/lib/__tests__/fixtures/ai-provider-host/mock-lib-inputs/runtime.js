'use strict';

// @intent Mock runtime mirroring mock-lib, used for input/persistence tests
function createMockRuntime(opts) {
  const options = opts || {};
  const defaultModel = options.model || 'mock-default';
  return {
    defaultModel,
    async isAvailable() {
      return true;
    },
    async merge(req) {
      const model = req && req.model ? req.model : defaultModel;
      const current = req && typeof req.currentFileContent === 'string' ? req.currentFileContent : '';
      return { ok: true, mergedContent: `${current}\n<<<MOCK model=${model}>>>` };
    },
    async prompt(req) {
      const text = req && typeof req.prompt === 'string' ? req.prompt : '';
      return { text };
    },
  };
}

module.exports = createMockRuntime;
module.exports.default = createMockRuntime;

