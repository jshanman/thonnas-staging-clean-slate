// @intent FEAT-018 phase 4: the generated secrets mapping is values-free, per-instance and collision-safe
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { renderSecretsCompose, secretVariableNames, slugFor, interpolationName, assertDistinctSlugs } from '../scripts/lib/secrets-compose.js';
// @ts-expect-error plain JS helper
import { slugFor as helperSlug } from '../scripts/lib/with-secrets.js';

describe('secretVariableNames', () => {
  it('prefixes imports, exports and internals; export/internal cloneTo are plain, import cloneTo stays prefixed', () => {
    const names = secretVariableNames([
      {
        imports: [{ name: 'DB_PW', cloneTo: 'WORKER_DB_PW' }],
        exports: [{ name: 'API_TOKEN', cloneTo: ['AWS_ACCESS_KEY_ID'] }],
        internal: [{ name: 'SESSION_SECRET' }],
      },
    ]);
    assert.deepStrictEqual(names, ['AWS_ACCESS_KEY_ID', 'SECRET__API_TOKEN', 'SECRET__DB_PW', 'SECRET__SESSION_SECRET', 'SECRET__WORKER_DB_PW']);
  });
  it('is empty without secrets', () => assert.deepStrictEqual(secretVariableNames([]), []));
});

describe('renderSecretsCompose', () => {
  it('maps every service of a component to values-free interpolations', () => {
    const out = renderSecretsCompose([{ instanceKey: 'api-main', services: ['api', 'api-worker'], variables: ['SECRET__DB_PASSWORD'] }]);
    assert.match(out, /services:\n {2}api:\n {4}environment:\n {6}"SECRET__DB_PASSWORD": "\$\{THONNAS_SECRET__API_MAIN__SECRET__DB_PASSWORD:-\}"/);
    assert.match(out, /api-worker:/);
    assert.ok(!/=|password123/i.test(out.replace(/:-/g, '')));
  });
  it('keeps aliased instances apart', () => {
    const out = renderSecretsCompose([
      { instanceKey: 'api::a', services: ['api-a'], variables: ['SECRET__K'] },
      { instanceKey: 'api::b', services: ['api-b'], variables: ['SECRET__K'] },
    ]);
    assert.ok(out.includes('THONNAS_SECRET__API__A__SECRET__K'));
    assert.ok(out.includes('THONNAS_SECRET__API__B__SECRET__K'));
  });
  it('is stable regardless of input order', () => {
    const a = { instanceKey: 'a', services: ['sa'], variables: ['SECRET__X'] };
    const b = { instanceKey: 'b', services: ['sb'], variables: ['SECRET__X'] };
    assert.strictEqual(renderSecretsCompose([a, b]), renderSecretsCompose([b, a]));
  });
  it('rejects slug collisions and duplicate services', () => {
    assert.throws(() => assertDistinctSlugs(['my-api', 'my_api']), /same secret variable prefix/);
    assert.throws(
      () => renderSecretsCompose([
        { instanceKey: 'a', services: ['s'], variables: ['SECRET__X'] },
        { instanceKey: 'b', services: ['s'], variables: ['SECRET__X'] },
      ]),
      /declared by both/,
    );
  });
  it('renders an empty mapping when no component has secrets', () => {
    assert.match(renderSecretsCompose([{ instanceKey: 'a', services: ['s'], variables: [] }]), /services: \{\}/);
  });
  it('uses the same slug rule as the start helper', () => {
    for (const k of ['api-main', 'api::primary', 'x.y-z::q']) assert.strictEqual(helperSlug(k), slugFor(k));
    assert.strictEqual(interpolationName('api-main', 'SECRET__K'), 'THONNAS_SECRET__API_MAIN__SECRET__K');
  });
});

describe('interpolation names', () => {
  it('refuses a variable Compose cannot interpolate', () => {
    assert.throws(() => interpolationName('api', 'SECRET__a.b'), /cannot interpolate/);
  });
});

