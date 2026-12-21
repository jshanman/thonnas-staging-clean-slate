/**
 * Test-only stub AI component: implements Thonnas CLI plugin contract.
 * @intent Satisfy createThonnasCliAiProvider for unit tests without real LLM backends
 */
'use strict';

/** @param {{ model: string }} opts */
function createThonnasCliAiProvider(opts) {
  const model = opts && typeof opts.model === 'string' ? opts.model : 'auto';
  return {
    name: 'ai-llm-stub',
    async generate() {
      return `[stub:${model}]`;
    },
    async isAvailable() {
      return true;
    },
  };
}

module.exports = { createThonnasCliAiProvider };

