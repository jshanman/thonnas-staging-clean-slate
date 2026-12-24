import { describe, it } from 'node:test';
import assert from 'node:assert';
import { prefixDeploySlug } from '../scripts/lib/deploy-slug-host.js';

describe('prefixDeploySlug', () => {
  it('prefixes the first label of a pattern that does not place the slug', () => {
    assert.strictEqual(prefixDeploySlug('{env}.api.{rootDomain}', 'demo'), 'demo-{env}.api.{rootDomain}');
    assert.strictEqual(prefixDeploySlug('https://{env}.api.{rootDomain}/v1', 'demo'), 'https://demo-{env}.api.{rootDomain}/v1');
  });

  it('leaves the pattern alone without a slug, with its own placeholder, or without a root domain', () => {
    for (const [pattern, slug] of [
      ['{env}.api.{rootDomain}', ''],
      ['{deploy-slug}.{env}.api.{rootDomain}', 'demo'],
      ['localhost', 'demo'],
    ]) {
      assert.strictEqual(prefixDeploySlug(pattern, slug), pattern);
    }
  });
});

