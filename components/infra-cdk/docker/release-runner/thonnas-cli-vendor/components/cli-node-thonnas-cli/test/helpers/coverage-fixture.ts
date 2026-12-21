/**
 * Deterministic fixture for `journeys coverage` tests (FEAT-015 Phase 3).
 * Expected numbers are hand-computed in
 * project/features/FEAT-015/sessions/2026-11-14T12-00-00_feat-015/phases/phase-3/fixture-cov-expectations.md
 * (written before the implementation). Do not change file contents without updating that document.
 */

import * as fs from 'fs-extra';
import * as path from 'path';

export interface CoverageFixtureOptions {
  /** Root `thonnas-journeys.json` (project unit). When false, `scripts/` becomes the `unowned` bucket. */
  withProjectUnit?: boolean;
}

async function write(root: string, rel: string, content: string): Promise<void> {
  const p = path.join(root, rel);
  await fs.mkdirp(path.dirname(p));
  await fs.writeFile(p, content, 'utf8');
}

const journey = (id: string, scope: string, status: string, owned: string[], ids: string[], extra: Record<string, unknown> = {}) => ({
  id,
  actor: { type: 'person' },
  scope,
  steps: [{ id: 's1', description: 'one', use_case_ids: ids }],
  use_case_ids: ids,
  owned_paths: owned,
  status,
  ...extra,
});

// @intent Create the coverage fixture under `root` (which must already exist and be a project root candidate)
export async function createCoverageFixture(root: string, options: CoverageFixtureOptions = {}): Promise<void> {
  const withProjectUnit = options.withProjectUnit !== false;
  await fs.mkdirp(path.join(root, '.thonnas'));
  const api = 'components/api';

  await write(root, `${api}/thonnas-package.json`, JSON.stringify({ name: '@demo/api', version: '1.0.0', thonnas: { package_type: 'component', module_path: 'src/modules' } }));
  await write(
    root,
    `${api}/thonnas-journeys.json`,
    JSON.stringify({
      journeys: [
        journey('api.orders', 'component', 'active', ['src/orders.ts', 'src/handlers.ts'], ['OrderCreate', 'OrderAdmin', 'OrderPay']),
        journey('api.draft', 'component', 'draft', ['src/native.go'], ['OrderGo']),
      ],
      use_cases: {
        OrderCreate: { domain: 'order-management' },
        OrderAdmin: { domain: 'order-management' },
        OrderGo: { domain: 'order-management' },
        OrderPay: { domain: 'payments' },
      },
    }),
  );
  await write(
    root,
    `${api}/src/orders.ts`,
    [
      '// @usecase OrderCreate@1.0.0',
      'export function createOrder() { return 1; }',
      'export function helper() { return 2; }',
      '// @usecase OrderAdmin@1.0.0',
      'export class AdminService {',
      '  run() { return 1; }',
      '  stop() { return 2; }',
      '}',
      '',
    ].join('\n'),
  );
  await write(root, `${api}/src/handlers.ts`, ['// @usecase OrderPay@1.0.0', 'export const payHandler = () => 1;', 'export const plainHandler = () => 2;', ''].join('\n'));
  await write(root, `${api}/src/consts.ts`, 'export const LIMIT = 5;\n');
  await write(root, `${api}/src/native.go`, '// @usecase OrderGo@1.0.0\nfunc Native() {}\n');
  // excluded: tests, generated output, declaration files
  await write(root, `${api}/src/orders.test.ts`, '// @usecase NotCounted@1.0.0\nexport function t() {}\n');
  await write(root, `${api}/src/generated/gen.ts`, 'export function gen() {}\n');
  await write(root, `${api}/src/types.d.ts`, 'export type T = number;\n');

  const tmx = `${api}/src/modules/tm-x`;
  await write(root, `${tmx}/thonnas-package.json`, JSON.stringify({ name: '@demo/tm-x', version: '1.0.0', thonnas: { package_type: 'module' } }));
  await write(
    root,
    `${tmx}/thonnas-journeys.json`,
    JSON.stringify({ journeys: [journey('tm-x.do', 'module', 'active', ['src/**'], ['XDo'])], use_cases: { XDo: { domain: 'loyalty' } } }),
  );
  await write(root, `${tmx}/src/x.ts`, ['// @usecase XDo@1.0.0', 'export function xdo() { return 1; }', 'export function xother() { return 2; }', ''].join('\n'));

  await write(root, 'scripts/run.ts', ['// @usecase ProjectFlow@1.0.0', 'export function runAll() { return 1; }', ''].join('\n'));
  await write(root, 'scripts/other.ts', 'export function other() { return 2; }\n');
  if (withProjectUnit) {
    await write(
      root,
      'thonnas-journeys.json',
      JSON.stringify({ journeys: [journey('proj.flow', 'project', 'active', ['scripts/**'], ['ProjectFlow'])], use_cases: { ProjectFlow: { domain: 'platform' } } }),
    );
  }
}

