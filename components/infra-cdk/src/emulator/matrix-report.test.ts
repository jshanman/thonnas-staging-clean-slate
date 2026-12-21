import { describe, expect, it } from '@jest/globals';
import {
  exitCodeFor,
  formatMatrixTable,
  isNoChangeDeploy,
  notAttemptedResult,
  parseMatrixArgs,
  selectFamilies,
  type MatrixReport,
} from './matrix-report';
import { getFamily } from './families';

describe('parseMatrixArgs', () => {
  it('parses --only and --include-rds in either form', () => {
    expect(parseMatrixArgs([])).toEqual({ includeRds: false, includeKnownGaps: false });
    expect(parseMatrixArgs(['--only', 'network,events', '--include-rds'])).toEqual({ only: ['network', 'events'], includeRds: true, includeKnownGaps: false });
    expect(parseMatrixArgs(['--include-known-gaps'])).toEqual({ includeRds: false, includeKnownGaps: true });
    expect(parseMatrixArgs(['--only=rds'])).toEqual({ only: ['rds'], includeRds: false, includeKnownGaps: false });
  });

  it('rejects unknown options and a missing --only value', () => {
    expect(() => parseMatrixArgs(['--bogus'])).toThrow(/Unknown option/);
    expect(() => parseMatrixArgs(['--only'])).toThrow(/comma-separated/);
    expect(() => parseMatrixArgs(['--only', '--include-rds'])).toThrow(/comma-separated/);
  });
});

describe('selectFamilies', () => {
  it('runs every family except the known-gap ones by default, and lists those as not attempted', () => {
    const { run, notAttempted } = selectFamilies({ includeRds: false, includeKnownGaps: false });
    expect(run.map((f) => f.name)).toEqual(['network', 'ecs-alb', 'website', 'storage', 'events', 'docdb', 'redis', 'rds']);
    expect(notAttempted.map((f) => f.name)).toEqual(['ecs-alb-dns', 'compose-host']);
  });

  it('runs rds by default (its emulator workaround), with or without the old --include-rds flag', () => {
    expect(selectFamilies({ only: ['rds'], includeRds: false, includeKnownGaps: false }).run.map((f) => f.name)).toEqual(['rds']);
    expect(selectFamilies({ only: ['rds'], includeRds: true, includeKnownGaps: false }).run.map((f) => f.name)).toEqual(['rds']);
  });

  it('honors --only and rejects unknown family names', () => {
    expect(selectFamilies({ only: ['storage', 'network'], includeRds: false, includeKnownGaps: false }).run.map((f) => f.name)).toEqual(['network', 'storage']);
    expect(() => selectFamilies({ only: ['nope'], includeRds: false, includeKnownGaps: false })).toThrow(/Unknown family: nope/);
  });
});

describe('known gaps', () => {
  it('--include-known-gaps runs ecs-alb-dns and compose-host, so nothing is left not attempted', () => {
    const { run, notAttempted } = selectFamilies({ includeRds: false, includeKnownGaps: true });
    expect(run.map((f) => f.name)).toContain('ecs-alb-dns');
    expect(run.map((f) => f.name)).toContain('compose-host');
    expect(notAttempted).toEqual([]);
  });
});

describe('isNoChangeDeploy', () => {
  it('is true only when every stack reports (no changes)', () => {
    const out = '✅  EmuA (no changes)\n✅  EmuB (no changes)';
    expect(isNoChangeDeploy(out, ['EmuA', 'EmuB'])).toBe(true);
    expect(isNoChangeDeploy('✅  EmuA (no changes)\n✅  EmuB', ['EmuA', 'EmuB'])).toBe(false);
    expect(isNoChangeDeploy('', ['EmuA'])).toBe(false);
  });
});

describe('report formatting', () => {
  const report: MatrixReport = {
    generatedAt: '2026-11-12T00:00:00.000Z',
    endpoint: 'https://127.0.0.1:9297',
    families: [
      { name: 'network', status: 'pass', firstDeploy: 'success', secondDeploy: 'no-changes', failure: null, secretsConfirmed: null },
      {
        name: 'docdb',
        status: 'fail',
        firstDeploy: 'failed',
        secondDeploy: 'skipped',
        failure: { stack: 'EmuDocDb', resourceType: 'AWS::DocDB::DBCluster', logicalId: 'Cluster', message: 'boom', status: 'CREATE_FAILED' },
        secretsConfirmed: false,
      },
      notAttemptedResult(getFamily('compose-host')),
    ],
  };

  it('marks a known-gap family as not attempted and names the failing resource', () => {
    const table = formatMatrixTable(report);
    expect(table).toContain('not attempted (known gap)');
    expect(table).toContain('EmuDocDb / AWS::DocDB::DBCluster / Cluster: boom');
    expect(table.split('\n')[0]).toMatch(/^family\s+status\s+first deploy\s+second deploy\s+detail/);
  });

  it('shows the pre-existing-stacks note and the secrets confirmation together on a passing family', () => {
    const table = formatMatrixTable({
      ...report,
      families: [{ ...report.families[0], name: 'docdb', secretsConfirmed: true, note: 'stacks already existed (earlier run)' }],
    });
    expect(table).toContain('stacks already existed (earlier run); secrets confirmed');
  });

  it('exits non-zero on a failed family but not for not-attempted ones', () => {
    expect(exitCodeFor(report)).toBe(1);
    expect(exitCodeFor({ ...report, families: [report.families[0], report.families[2]] })).toBe(0);
  });

  it('the not-attempted result for a known-gap family carries its reason and has the agreed JSON shape', () => {
    const host = notAttemptedResult(getFamily('compose-host'));
    expect(host).toMatchObject({ name: 'compose-host', status: 'not-attempted', firstDeploy: 'skipped', secondDeploy: 'skipped', failure: null });
    expect(host.note).toContain('BlockDeviceMappings');
  });
});

