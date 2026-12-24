import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { aggregateComponentMetadata } from '../../resolution/aggregate';
import { ConfigDoctor } from '../config-doctor';
import { exitCodeForReport } from '../types';
import { formatJson, formatTerminal } from '../format';

jest.mock('../../resolution/aggregate', () => {
  const actual = jest.requireActual('../../resolution/aggregate') as Record<string, unknown>;
  return { ...actual, loadAggregatedMetadata: jest.fn() };
});
import { loadAggregatedMetadata } from '../../resolution/aggregate';

const CANARY = 'CANARY-s3cret-0123456789';
let root: string;
let svcDir: string;
let modDir: string;

const write = async (p: string, body: string) => {
  await fs.mkdir(path.dirname(p), { recursive: true });
  await fs.writeFile(p, body);
};

const buildMetadata = () => {
  const secrets = [
    {
      componentKey: 'svc',
      filePath: path.join(svcDir, 'thonnas-secrets.json'),
      data: {
        imports: [],
        exports: [
          { name: 'KEY_ID', sourceType: 'user-provided', guide: 'docs/g.md', verify: 'scripts/pair.js' },
          { name: 'KEY_SECRET', sourceType: 'user-provided', guide: 'docs/g.md', verify: 'scripts/pair.js' },
          { name: 'BAD', sourceType: 'user-provided', guide: 'docs/bad.md', verify: 'scripts/fail.js' },
          { name: 'GONE', sourceType: 'user-provided', guide: 'docs/gone.md', verify: 'scripts/gone.js' },
          { name: 'OPTIONAL_GONE', sourceType: 'user-provided', required: false },
          { name: 'FREEFORM', sourceType: 'user-provided' },
          { name: 'NETDOWN', sourceType: 'user-provided', verify: 'scripts/net.js' },
          { name: 'GENERATED', sourceType: 'generated' },
        ],
      },
    },
    {
      componentKey: 'svc',
      moduleAlias: 'pay',
      filePath: path.join(modDir, 'thonnas-secrets.json'),
      data: { imports: [], exports: [{ name: 'MOD_KEY', sourceType: 'user-provided', guide: 'docs/mod.md', verify: 'scripts/pair.js' }] },
    },
  ];
  const config = [
    {
      componentKey: 'svc',
      filePath: path.join(svcDir, 'thonnas-config.json'),
      data: { imports: [], exports: [
        { name: 'REGION', sourceType: 'user-provided' },
        { name: 'OPTIONAL_CFG', sourceType: 'user-provided', required: false },
        { name: 'REQUIRED_CFG', sourceType: 'user-provided' },
      ] },
    },
  ];
  return aggregateComponentMetadata(config as never, secrets as never);
};

const values: Record<string, string | undefined> = {
  KEY_ID: 'AKIA-ID',
  KEY_SECRET: CANARY,
  BAD: 'bad-value',
  FREEFORM: 'whatever',
  NETDOWN: 'n',
  MOD_KEY: 'mod-secret',
  REGION: 'eu-west-1',
};

const make = (opts: Record<string, unknown> = {}) =>
  new ConfigDoctor(
    { projectRoot: root, env: 'development', yes: true, nonInteractive: true, ...opts } as never,
    {
      resolveSecret: async (e) => values[e.name],
      resolveConfig: async (e) => values[e.name],
    },
  );

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'config-doctor-'));
  svcDir = path.join(root, 'components', 'svc');
  modDir = path.join(svcDir, 'modules', 'pay');
  await write(path.join(svcDir, 'scripts', 'pair.js'), `require('fs').appendFileSync(${JSON.stringify(path.join(root, 'runs.log'))},'x');console.log('pair ok '+process.env.KEY_SECRET);`);
  await write(path.join(svcDir, 'scripts', 'fail.js'), "console.log('rejected');process.exit(1);");
  await write(path.join(svcDir, 'scripts', 'net.js'), "console.log('offline');process.exit(2);");
  await write(path.join(modDir, 'scripts', 'pair.js'), "console.log('module ok');");
});
afterAll(async () => {
  await fs.rm(root, { recursive: true, force: true });
});
beforeEach(async () => {
  await fs.rm(path.join(root, 'runs.log'), { force: true });
  await fs.rm(path.join(root, '.thonnas'), { recursive: true, force: true });
  (loadAggregatedMetadata as jest.Mock).mockImplementation(async () => ({
    aggregated: buildMetadata(),
    registry: { getByKey: () => [{ directory: svcDir }] },
  }));
});

const statusOf = (report: { results: Array<{ name: string; status: string }> }, name: string) =>
  report.results.find((r) => r.name === name)?.status;

describe('ConfigDoctor.run', () => {
  it('classifies pass, fail, unverified, missing, skipped', async () => {
    const report = await make().run();
    expect(statusOf(report, 'KEY_ID')).toBe('pass');
    expect(statusOf(report, 'KEY_SECRET')).toBe('pass');
    expect(statusOf(report, 'BAD')).toBe('fail');
    expect(statusOf(report, 'NETDOWN')).toBe('unverified');
    expect(statusOf(report, 'GONE')).toBe('missing');
    // Phase 8: an optional config entry with no value is skipped; optional secrets stay missing (guide listed)
    expect(statusOf(report, 'OPTIONAL_GONE')).toBe('missing');
    expect(statusOf(report, 'OPTIONAL_CFG')).toBe('skipped');
    expect(report.results.find((r) => r.name === 'OPTIONAL_CFG')?.required).toBe(false);
    expect(statusOf(report, 'REQUIRED_CFG')).toBe('missing');
    expect(report.results.find((r) => r.name === 'MOD_KEY')?.guide).toBe(
      path.relative(root, path.join(modDir, 'docs', 'mod.md')).split(path.sep).join('/'),
    );
    expect(statusOf(report, 'FREEFORM')).toBe('skipped');
    expect(statusOf(report, 'REGION')).toBe('skipped');
    expect(report.results.find((r) => r.name === 'GENERATED')).toBeUndefined();
    expect(report.results.find((r) => r.name === 'FREEFORM')?.message).toContain('no verify script declared');
  });

  it('runs a shared script once for the key pair', async () => {
    await make().run();
    expect((await fs.readFile(path.join(root, 'runs.log'), 'utf8')).length).toBe(1);
  });

  it('puts the guide path on fail and missing results, relative to the project', async () => {
    const report = await make().run();
    expect(report.results.find((r) => r.name === 'BAD')?.guide).toBe('components/svc/docs/bad.md');
    expect(report.results.find((r) => r.name === 'GONE')?.guide).toBe('components/svc/docs/gone.md');
  });

  it('fails the exit code for a fail or a required missing, not for optional missing', async () => {
    const report = await make().run();
    expect(exitCodeForReport(report, false)).toBe(1);
    const only = await make({ component: 'svc', module: 'pay' }).run();
    expect(only.results.map((r) => r.name)).toEqual(['MOD_KEY']);
    expect(exitCodeForReport(only, false)).toBe(0);
  });

  it('fails the run for a failed value even when the entry is optional', () => {
    const report = {
      schemaVersion: 1 as const,
      env: 'development',
      nonInteractive: true,
      summary: {} as never,
      results: [
        { name: 'A', scope: 's', kind: 'secret' as const, required: false, status: 'fail' as const },
        { name: 'B', scope: 's', kind: 'secret' as const, required: false, status: 'missing' as const },
      ],
    };
    expect(exitCodeForReport(report, false)).toBe(1);
    expect(exitCodeForReport({ ...report, results: [report.results[1]] }, false)).toBe(0);
  });

  it('treats unverified and untrusted as failures only under --strict', async () => {
    const report = {
      schemaVersion: 1 as const,
      env: 'development',
      nonInteractive: true,
      summary: {} as never,
      results: [{ name: 'A', scope: 's', kind: 'secret' as const, required: true, status: 'unverified' as const }],
    };
    expect(exitCodeForReport(report, false)).toBe(0);
    expect(exitCodeForReport(report, true)).toBe(1);
  });

  it('filters by component', async () => {
    const report = await make({ component: 'nope' }).run();
    expect(report.results).toHaveLength(0);
  });

  it('reports untrusted and runs nothing without --yes when non-interactive', async () => {
    const prompt = jest.fn(async (_m: string) => 'y');
    const report = await make({ yes: false, prompt }).run();
    expect(statusOf(report, 'KEY_ID')).toBe('untrusted');
    expect(statusOf(report, 'BAD')).toBe('untrusted');
    expect(prompt).not.toHaveBeenCalled();
    await expect(fs.access(path.join(root, 'runs.log'))).rejects.toThrow();
  });

  it('does not run a group when one of its values is missing, and says which', async () => {
    const saved = values.KEY_SECRET;
    values.KEY_SECRET = undefined;
    try {
      const report = await make().run();
      expect(statusOf(report, 'KEY_SECRET')).toBe('missing');
      expect(statusOf(report, 'KEY_ID')).toBe('unverified');
      expect(report.results.find((r) => r.name === 'KEY_ID')?.message).toContain('KEY_SECRET');
    } finally {
      values.KEY_SECRET = saved;
    }
  });

  it('never leaks a secret value into the report, JSON or terminal output', async () => {
    const report = await make().run();
    const rendered = [JSON.stringify(report), formatJson(report), formatTerminal(report)].join('\n');
    expect(rendered).not.toContain(CANARY);
    expect(rendered).not.toContain('mod-secret');
    expect(report.results.find((r) => r.name === 'KEY_ID')?.message).toBe('pair ok ***');
  });

  it('emits the stable JSON shape', async () => {
    const parsed = JSON.parse(formatJson(await make().run()));
    expect(Object.keys(parsed).sort()).toEqual(['env', 'nonInteractive', 'results', 'schemaVersion', 'summary']);
    expect(parsed.schemaVersion).toBe(1);
    expect(Object.keys(parsed.summary).sort()).toEqual(['fail', 'missing', 'pass', 'skipped', 'untrusted', 'unverified']);
  });

  it('verifies component instances that share a package separately', async () => {
    await write(path.join(svcDir, 'scripts', 'eq.js'), "process.exit(process.env.INST_KEY==='good'?0:1);");
    (loadAggregatedMetadata as jest.Mock).mockImplementation(async () => ({
      aggregated: aggregateComponentMetadata(
        [],
        ['a', 'b'].map((alias) => ({
          componentKey: 'svc',
          componentAlias: alias,
          filePath: path.join(svcDir, 'thonnas-secrets.json'),
          data: { imports: [], exports: [{ name: 'INST_KEY', sourceType: 'user-provided', verify: 'scripts/eq.js' }] },
        })) as never,
      ),
      registry: { getByKey: () => [{ directory: svcDir }] },
    }));
    const doctor = new ConfigDoctor(
      { projectRoot: root, env: 'development', yes: true, nonInteractive: true } as never,
      { resolveSecret: async (e) => (e.componentAlias === 'a' ? 'bad' : 'good'), resolveConfig: async () => undefined },
    );
    const report = await doctor.run();
    const byScope = Object.fromEntries(report.results.map((r) => [r.scope, r.status]));
    expect(byScope).toEqual({ a: 'fail', b: 'pass' });
  });
});

