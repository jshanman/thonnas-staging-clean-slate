// @intent FEAT-016: the port manifest built from compose files (what e2e-build writes to generated/host-ports.json)
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { buildPortManifest, type PortSource } from '../scripts/lib/compose-discovery.js';

const files: Record<string, string> = {
  '/api.yml': `
services:
  api:
    ports:
      - "\${API_HOST_PORT:-3000}:3000"
      - "127.0.0.1:\${API_DEBUG_PORT:-9229}:9229"
`,
  '/db.yml': `
services:
  db:
    ports:
      - "5432:5432"
`,
  '/api-override.yml': `
services:
  api:
    ports:
      - "\${API_HOST_PORT:-3000}:3000"
`,
  '/odd.yml': `
services:
  odd:
    ports:
      - "8000-8010:8000-8010"
      - "\${lower_port:-7000}:7000"
`,
  '/conflict.yml': `
services:
  api2:
    ports:
      - "\${API_HOST_PORT:-3001}:3000"
`,
  '/none.yml': 'services:\n  x:\n    image: nginx\n',
};
const read = async (p: string): Promise<string> => files[p];
const src = (componentKey: string, composePath: string): PortSource => ({ componentKey, composePath });

describe('buildPortManifest', () => {
  it('lists env var ports with defaults, label and bind address', async () => {
    const { manifest, warnings } = await buildPortManifest([src('api-nest', '/api.yml')], read);
    assert.deepStrictEqual(manifest, {
      schema_version: 1,
      ports: [
        { key: 'API_DEBUG_PORT', default: 9229, label: 'api-nest', bind: '127.0.0.1' },
        { key: 'API_HOST_PORT', default: 3000, label: 'api-nest' },
      ],
    });
    assert.deepStrictEqual(warnings, []);
  });

  it('flags literal ports as not remappable with a generated key', async () => {
    const { manifest } = await buildPortManifest([src('postgres-db', '/db.yml')], read);
    assert.deepStrictEqual(manifest.ports, [
      { key: 'LITERAL_POSTGRES_DB_5432', default: 5432, label: 'postgres-db', remappable: false },
    ]);
  });

  it('merges the same key and default from a fragment and its override', async () => {
    const { manifest } = await buildPortManifest([src('api-nest', '/api.yml'), src('api-nest', '/api-override.yml')], read);
    assert.strictEqual(manifest.ports.filter((p) => p.key === 'API_HOST_PORT').length, 1);
  });

  it('warns and keeps the first entry when one key has two defaults, without failing the build', async () => {
    const { manifest, warnings } = await buildPortManifest([src('api-nest', '/api.yml'), src('api2', '/conflict.yml')], read);
    assert.strictEqual(manifest.ports.filter((p) => p.key === 'API_HOST_PORT').length, 1);
    assert.strictEqual(manifest.ports.find((p) => p.key === 'API_HOST_PORT')?.default, 3000);
    assert.match(warnings.join('\n'), /API_HOST_PORT has default 3000 .* and 3001/);
  });

  it('warns about ranges and lower-case env var names without failing', async () => {
    const { manifest, warnings } = await buildPortManifest([src('odd', '/odd.yml')], read);
    assert.strictEqual(warnings.length, 2);
    assert.match(warnings.join('\n'), /8000-8010/);
    assert.match(warnings.join('\n'), /lower_port/);
    assert.deepStrictEqual(manifest.ports, [{ key: 'LITERAL_ODD_7000', default: 7000, label: 'odd', remappable: false }]);
  });

  it('adds extra entries such as the reverse proxy and sorts by key', async () => {
    const { manifest } = await buildPortManifest([src('api-nest', '/api.yml')], read, [
      { key: 'REVERSE_PROXY_HOST_PORT', default: 80, label: 'infra-docker-reverse-proxy' },
    ]);
    assert.deepStrictEqual(
      manifest.ports.map((p) => p.key),
      ['API_DEBUG_PORT', 'API_HOST_PORT', 'REVERSE_PROXY_HOST_PORT'],
    );
  });

  it('is deterministic whatever the order of the sources', async () => {
    const a = await buildPortManifest([src('api-nest', '/api.yml'), src('postgres-db', '/db.yml')], read);
    const b = await buildPortManifest([src('postgres-db', '/db.yml'), src('api-nest', '/api.yml')], read);
    assert.deepStrictEqual(a.manifest, b.manifest);
  });

  it('writes an empty manifest when nothing publishes a port', async () => {
    const { manifest } = await buildPortManifest([src('x', '/none.yml')], read);
    assert.deepStrictEqual(manifest, { schema_version: 1, ports: [] });
  });
});

