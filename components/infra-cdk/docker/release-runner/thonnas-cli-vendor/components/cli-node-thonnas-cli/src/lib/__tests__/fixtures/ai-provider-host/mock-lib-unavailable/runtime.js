'use strict';

// @intent Mock runtime that reports unavailable, to exercise bootstrap rollback
function createMockRuntime(opts) {
  const options = opts || {};
  return {
    defaultModel: options.model || 'mock-default',
    async isAvailable() {
      return false;
    },
    async merge() {
      return { ok: false, error: 'unavailable' };
    },
  };
}

module.exports = createMockRuntime;
module.exports.default = createMockRuntime;

