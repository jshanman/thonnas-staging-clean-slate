/**
 * Child-process smoke: registerHooks resolves @thonnas/* from a libs dir.
 * Invoked by Jest via spawn(process.execPath) so it runs outside Jest's VM.
 *
 * Usage: node ai-lib-resolve.smoke.cjs <libsDir> <providerKey>
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { registerHooks, createRequire } = require('module');

const libsDir = process.argv[2];
const providerKey = process.argv[3] || 'ai-provider-ollama';
if (!libsDir) {
  console.error('usage: ai-lib-resolve.smoke.cjs <libsDir> [providerKey]');
  process.exit(2);
}

const providerRoot = path.join(libsDir, providerKey);
const entry = path.join(providerRoot, 'dist', 'runtime.js');
if (!fs.existsSync(entry)) {
  console.error('missing runtime entry', entry);
  process.exit(2);
}

function resolveThonnas(request) {
  if (!request.startsWith('@thonnas/')) return undefined;
  const name = request.includes('/', 9) ? request.slice(0, request.indexOf('/', 9)) : request;
  const key = name.slice('@thonnas/'.length);
  const libRoot = path.join(libsDir, key);
  const pkgPath = path.join(libRoot, 'package.json');
  if (!fs.existsSync(pkgPath)) return undefined;
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const main = pkg.main || 'dist/index.js';
  const abs = path.resolve(libRoot, main);
  return fs.existsSync(abs) ? abs : undefined;
}

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (typeof specifier === 'string' && specifier.startsWith('@thonnas/')) {
      const mapped = resolveThonnas(specifier);
      if (mapped) {
        return { shortCircuit: true, url: pathToFileURL(mapped).href, format: 'commonjs' };
      }
    }
    return nextResolve(specifier, context);
  },
});

try {
  global.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({}),
    text: async () => '',
  });
  const req = createRequire(entry);
  const factory = req(entry);
  const runtime = typeof factory === 'function' ? factory({}) : factory.default({});
  if (!runtime || typeof runtime.merge !== 'function') {
    throw new Error('runtime missing merge()');
  }
  console.log(JSON.stringify({ ok: true, defaultModel: runtime.defaultModel }));
} catch (error) {
  console.error(error && error.stack ? error.stack : String(error));
  process.exit(1);
} finally {
  hooks.deregister();
}

