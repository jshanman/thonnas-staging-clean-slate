import { describe, expect, it } from '@jest/globals';
import { classify, exitCodeForReport } from './fidelity-report';
import type { FamilySpec } from './families';
import type { KnownGap } from './known-gaps';
import type { FamilyResult, MatrixReport } from './matrix-report';

const spec = (name: string, stackIds: string[], attemptedByDefault = true): FamilySpec =>
  ({ name, description: name, stackIds, attemptedByDefault, requiredResourceTypes: [], needs: [], createsSecrets: false, build: () => undefined as never }) as unknown as FamilySpec;

const families = [spec('network', ['EmuNetwork']), spec('website', ['EmuWebNet', 'EmuWeb'], false), spec('events', ['EmuEvents'])];

const gap = (overrides: Partial<KnownGap> = {}): KnownGap => ({
  family: 'website',
  resourceType: 'AWS::Route53::RecordSet',
  reason: 'The Route 53 handler rejects an alias with a null evaluateTargetHealth.',
  observedIn: '1.0.338',
  ...overrides,
});

const passed = (name: string, resourceTypes: string[] = ['AWS::X::Y']): FamilyResult => ({
  name: name as FamilyResult['name'],
  status: 'pass',
  firstDeploy: 'success',
  secondDeploy: 'no-changes',
  failure: null,
  secretsConfirmed: null,
  resourceTypes,
});

const failed = (name: string, failure: Record<string, string>): FamilyResult => ({
  name: name as FamilyResult['name'],
  status: 'fail',
  firstDeploy: 'failed',
  secondDeploy: 'skipped',
  failure: failure as never,
  secretsConfirmed: null,
});

const matrix = (results: FamilyResult[]): MatrixReport => ({ generatedAt: '2026-11-13T00:00:00.000Z', endpoint: 'https://127.0.0.1:9297', cdkVersion: '2.1', families: results });

const run = (results: FamilyResult[], gaps: KnownGap[] = [gap()]) =>
  classify({ matrix: matrix(results), gaps, emulatorVersion: '1.0.338', families });

describe('classify (AC-9.1, AC-9.2)', () => {
  it('labels the report with the emulator version and carries the resource types created per family', () => {
    const report = run([passed('network', ['AWS::EC2::VPC', 'AWS::EC2::Subnet'])]);
    expect(report.emulatorVersion).toBe('1.0.338');
    expect(report.families[0].resourceTypes).toEqual(['AWS::EC2::VPC', 'AWS::EC2::Subnet']);
    expect(report.stacks).toEqual([{ name: 'EmuNetwork', family: 'network', status: 'pass' }]);
    expect(report.regressions).toEqual([]);
    expect(exitCodeForReport(report)).toBe(0);
  });

  it('a failure on a known gap is an expected failure with the reason, and does not change the exit code', () => {
    const report = run([passed('network'), failed('website', { stack: 'EmuWeb', status: 'CREATE_FAILED', resourceType: 'AWS::Route53::RecordSet', logicalId: 'Alias', message: 'bad alias' })]);
    const web = report.stacks.filter((s) => s.family === 'website');
    expect(web.map((s) => [s.name, s.status])).toEqual([['EmuWebNet', 'pass'], ['EmuWeb', 'expected-fail']]);
    expect(web[1].expectedFailReason).toMatch(/evaluateTargetHealth/);
    expect(web[1].failingResource).toBe('AWS::Route53::RecordSet / Alias');
    expect(report.families.find((f) => f.name === 'website')?.status).toBe('expected-fail');
    expect(report.regressions).toEqual([]);
    expect(exitCodeForReport(report)).toBe(0);
  });

  it('a failure on a family that is not on the list is a regression', () => {
    const report = run([failed('events', { stack: 'EmuEvents', status: 'CREATE_FAILED', resourceType: 'AWS::SNS::Topic', logicalId: 'T', message: 'boom' })]);
    expect(report.stacks[0].status).toBe('fail');
    expect(report.regressions).toHaveLength(1);
    expect(report.regressions[0]).toMatch(/events: failed on AWS::SNS::Topic: boom/);
    expect(exitCodeForReport(report)).toBe(1);
  });

  it('a listed family that fails on a different resource type is still a regression', () => {
    const report = run([failed('website', { stack: 'EmuWeb', status: 'CREATE_FAILED', resourceType: 'AWS::CloudFront::Distribution', logicalId: 'D', message: 'other' })]);
    expect(report.stacks.at(-1)?.status).toBe('fail');
    expect(report.regressions[0]).toMatch(/the known gap is AWS::Route53::RecordSet/);
    expect(exitCodeForReport(report)).toBe(1);
  });

  it('an expected failure that now passes is a regression, so the entry gets removed on purpose', () => {
    const report = run([passed('website')]);
    expect(report.families[0].status).toBe('regression');
    expect(report.stacks.every((s) => s.status === 'pass')).toBe(true);
    expect(report.regressions[0]).toMatch(/website: listed as an expected failure but now passes/);
    expect(exitCodeForReport(report)).toBe(1);
  });

  it('a family that was not attempted is listed without stacks and is not a regression', () => {
    const report = run([{ name: 'website', status: 'not-attempted', firstDeploy: 'skipped', secondDeploy: 'skipped', failure: null, secretsConfirmed: null, note: 'not attempted (known gap)' }]);
    expect(report.families[0].status).toBe('not-attempted');
    expect(report.stacks).toEqual([]);
    expect(exitCodeForReport(report)).toBe(0);
  });

  it('a failure whose resource could not be read is a regression even on a listed family, and marks every stack of the family', () => {
    const report = run([failed('website', { message: 'Early validation failed for change set', resourceType: '' })], [gap()]);
    expect(report.stacks.map((s) => s.status)).toEqual(['fail', 'fail']);
    expect(report.regressions[0]).toMatch(/could not be read, so it cannot be confirmed as the known gap/);
    expect(exitCodeForReport(report)).toBe(1);
  });

  it('lists known gaps that no family exercises, without classifying them', () => {
    const notExercised = gap({ family: undefined, resourceType: 'AWS::CertificateManager::Certificate', reason: 'DNS validation never completes.' });
    const report = run([passed('network')], [notExercised]);
    expect(report.gapsNotExercised).toEqual([notExercised]);
    expect(report.regressions).toEqual([]);
  });

  it('rejects a result for a family it does not know', () => {
    expect(() => run([passed('mystery')])).toThrow(/unknown family "mystery"/);
  });
});

