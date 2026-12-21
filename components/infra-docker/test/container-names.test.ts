// @intent FEAT-016: fixed container names block a second checkout of a project; detect them and warn
import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  findLiteralContainerNames,
  findTopLevelVolumeNames,
  validateContainerNames,
  type DiscoveryEntry,
} from '../scripts/lib/compose-discovery.js';

const entry = (key: string): DiscoveryEntry => ({
  componentKey: key,
  composePath: `/components/${key}/docker-compose.yml`,
  relativePath: `../${key}/docker-compose.yml`,
});

describe('findLiteralContainerNames', () => {
  it('finds literal container names with their line numbers', () => {
    const yaml = ['services:', '  a:', '    image: x', '    container_name: mail-mailpit', '  b:', '    container_name: "quoted-name"'].join('\n');
    assert.deepStrictEqual(findLiteralContainerNames(yaml), [
      { line: 4, name: 'mail-mailpit' },
      { line: 6, name: 'quoted-name' },
    ]);
  });

  it('ignores names built from an environment variable', () => {
    assert.deepStrictEqual(findLiteralContainerNames('    container_name: ${PROJECT:-demo}-api'), []);
  });

  it('ignores commented lines and trailing comments are not part of the name', () => {
    const yaml = ['    # container_name: old-name', '    container_name: kept-name # explanation'].join('\n');
    assert.deepStrictEqual(findLiteralContainerNames(yaml), [{ line: 2, name: 'kept-name' }]);
  });

  it('returns nothing when no container names are set', () => {
    assert.deepStrictEqual(findLiteralContainerNames('services:\n  a:\n    image: x\n'), []);
  });

  it('handles Windows line endings', () => {
    assert.deepStrictEqual(findLiteralContainerNames('services:\r\n  a:\r\n    container_name: crlf-name\r\n'), [
      { line: 3, name: 'crlf-name' },
    ]);
  });
});

describe('validateContainerNames', () => {
  it('warns once per literal name, naming the component, file and line', async () => {
    const warnings: string[] = [];
    await validateContainerNames(
      [entry('mail-mailpit'), entry('api-nest')],
      async (p) => (p.includes('mail-mailpit') ? 'services:\n  m:\n    container_name: mail-mailpit\n' : 'services:\n  a:\n    image: x\n'),
      (m) => warnings.push(m),
    );
    assert.strictEqual(warnings.length, 1);
    assert.match(warnings[0], /mail-mailpit/);
    assert.match(warnings[0], /docker-compose\.yml:3/);
    assert.match(warnings[0], /second checkout/);
  });

  it('never throws, so a build keeps working for packages that still set one', async () => {
    await assert.doesNotReject(
      validateContainerNames([entry('x')], async () => '    container_name: fixed\n', () => undefined),
    );
  });
});

// @intent FEAT-016 Phase 6 (AC-9.12): the top-level volume names of a fragment, which two installs would share
describe('findTopLevelVolumeNames', () => {
  it('lists the top-level volume names and ignores service-level volume lines', () => {
    const yaml = [
      'services:',
      '  a:',
      '    volumes:',
      '      - data:/x',
      'volumes:',
      '  data:',
      '  "cache":',
      '    driver: local',
      '',
      'networks:',
      '  n: {}',
    ].join(String.fromCharCode(10));
    assert.deepStrictEqual(findTopLevelVolumeNames(yaml), [
      { name: 'data', line: 6 },
      { name: 'cache', line: 7 },
    ]);
  });

  it('returns nothing without a top-level volumes block', () => {
    assert.deepStrictEqual(findTopLevelVolumeNames(['services:', '  a:', '    image: x'].join(String.fromCharCode(10))), []);
  });
});

