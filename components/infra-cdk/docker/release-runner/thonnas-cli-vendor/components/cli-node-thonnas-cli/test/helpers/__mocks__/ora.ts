/**
 * Mock for ora (ES module) — used when running Jest so require('ora') does not load ESM.
 */

const ora = (_text?: string) => ({
  start() {
    return this;
  },
  succeed() {},
  fail() {},
  stop() {},
});

export default ora;

