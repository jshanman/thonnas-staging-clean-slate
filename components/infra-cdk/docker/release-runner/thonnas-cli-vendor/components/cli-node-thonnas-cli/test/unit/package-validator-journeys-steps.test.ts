/**
 * FEAT-015 AC-1.6: PackageValidator's thonnas-journeys-schema rule accepts the new optional fields
 * (step use_case_ids, use_cases map, domains) and still tolerates unknown top-level keys.
 */

import { PackageValidator } from '../../src/lib/package-validator';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';

describe('PackageValidator - thonnas-journeys-schema with FEAT-015 fields', () => {
  const validator = new PackageValidator();

  async function fixture(journeysContent: unknown): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pkgval-journeys-steps-'));
    await fs.writeJson(path.join(dir, 'thonnas-package.json'), { name: '@thonnas/fixture-journeys', version: '1.0.0' });
    await fs.writeJson(path.join(dir, 'thonnas-journeys.json'), journeysContent);
    return dir;
  }

  const journey = {
    id: 'fixture.journey',
    actor: { type: 'person' },
    scope: 'component',
    steps: [{ id: 's1', description: 'one', use_case_ids: ['Alpha'] }],
    use_case_ids: ['Alpha'],
    owned_paths: ['src/**'],
    status: 'active',
  };

  const errorsOf = async (content: unknown) =>
    (await validator.validate(await fixture(content))).errors.filter((e) => e.rule === 'thonnas-journeys-schema');

  it('accepts step use_case_ids, a use_cases map and a domains list', async () => {
    expect(await errorsOf({ journeys: [journey], use_cases: { Alpha: { domain: 'user-management' } }, domains: ['user-management'] })).toHaveLength(0);
  });

  it('accepts the documented example from cli/commands/journeys.md', async () => {
    const documented = {
      journeys: [
        {
          id: 'shop.checkout',
          actor: { type: 'person', role: 'buyer' },
          scope: 'component',
          steps: [
            { id: 'add', description: 'Add to cart', use_case_ids: ['Cart'] },
            { id: 'pay', description: 'Pay', use_case_ids: ['Payment'] },
          ],
          use_case_ids: ['Cart', 'Payment'],
          owned_paths: ['src/**'],
          status: 'active',
        },
      ],
      use_cases: { Cart: { domain: 'ecommerce' }, Payment: { domain: 'ecommerce' } },
      domains: ['ecommerce', 'user-management'],
    };
    expect(await errorsOf(documented)).toHaveLength(0);
  });

  it('still accepts unknown top-level keys (file schema is not strict)', async () => {
    expect(await errorsOf({ journeys: [journey], somethingFromTheFuture: { a: 1 } })).toHaveLength(0);
  });

  it('rejects a malformed domain slug with a schema error', async () => {
    const errors = await errorsOf({ journeys: [journey], use_cases: { Alpha: { domain: 'Not A Slug' } } });
    expect(errors).toHaveLength(1);
    expect(errors[0].message).toContain('use_cases.Alpha.domain');
  });
});

