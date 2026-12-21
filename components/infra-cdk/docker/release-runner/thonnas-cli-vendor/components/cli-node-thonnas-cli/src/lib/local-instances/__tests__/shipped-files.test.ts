/**
 * FEAT-016 phase 5 (T-5.11, learning L-29): the port manifest schema shipped invalid JSON through four phases because
 * nothing parsed it. Every JSON schema and compose file this component ships is parsed here, so a bad escape or a bad
 * indent fails a unit test instead of a user's run.
 *
 * js-yaml is a devDependency (it was already installed through eslint; declared here so the test does not rely on hoisting).
 */
import * as fs from 'fs-extra';
import * as path from 'path';

// eslint-disable-next-line @typescript-eslint/no-var-requires, @typescript-eslint/no-require-imports
const yaml = require('js-yaml') as { load(text: string): unknown };

const COMPONENT_ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const SCHEMAS = path.join(COMPONENT_ROOT, 'src', 'config', 'schemas');

describe('shipped schema files parse', () => {
  const files = fs.readdirSync(SCHEMAS).filter((f) => f.endsWith('.json'));

  it('finds the schemas', () => {
    expect(files).toContain('thonnas-port-manifest.schema.json');
    expect(files.length).toBeGreaterThan(0);
  });

  it.each(files)('%s is valid JSON', (file) => {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(SCHEMAS, file), 'utf8'));
    expect(parsed).not.toBeNull();
    expect(typeof parsed).toBe('object');
  });
});

describe('shipped compose files parse', () => {
  const files = fs.readdirSync(COMPONENT_ROOT).filter((f) => /^docker-compose.*\.ya?ml$/.test(f));

  it('finds the compose files', () => {
    expect(files).toEqual(expect.arrayContaining(['docker-compose.registry.yml', 'docker-compose.registry.override.yml']));
  });

  it.each(files)('%s is valid YAML with services or includes', (file) => {
    const parsed = yaml.load(fs.readFileSync(path.join(COMPONENT_ROOT, file), 'utf8')) as Record<string, unknown> | null;
    expect(parsed).not.toBeNull();
    expect(typeof parsed).toBe('object');
    expect(parsed!.services !== undefined || parsed!.include !== undefined).toBe(true);
  });

  it('the registry stack keeps its host port configurable', () => {
    const parsed = yaml.load(fs.readFileSync(path.join(COMPONENT_ROOT, 'docker-compose.registry.yml'), 'utf8')) as {
      services: Record<string, { ports?: string[] }>;
    };
    const ports = Object.values(parsed.services).flatMap((s) => s.ports ?? []);
    expect(ports).toContain('${REGISTRY_HOST_PORT:-3003}:3003');
  });
});

