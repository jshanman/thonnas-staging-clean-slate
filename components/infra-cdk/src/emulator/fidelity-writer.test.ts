import { afterEach, describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FidelityReport } from './fidelity-report';
import { reportSchema, toJson, toMarkdown, validateReport, writeReports } from './fidelity-writer';
import { parseValidateArgs } from './validate-cli';

const report = (): FidelityReport => ({
  emulatorVersion: '1.0.338',
  generatedAt: '2026-11-13T00:00:00.000Z',
  cdkVersion: '2.1100.0',
  endpoint: 'https://127.0.0.1:9297',
  stacks: [
    { name: 'EmuNetwork', family: 'network', status: 'pass' },
    { name: 'EmuWeb', family: 'website', status: 'expected-fail', expectedFailReason: 'Alias rejected | null evaluateTargetHealth', failingResource: 'AWS::Route53::RecordSet / Alias', message: 'bad' },
  ],
  families: [
    { name: 'network', status: 'pass', stacks: ['EmuNetwork'], resourceTypes: ['AWS::EC2::VPC'] },
    { name: 'website', status: 'expected-fail', stacks: ['EmuWeb'], resourceTypes: [] },
  ],
  gapsNotExercised: [{ resourceType: 'AWS::CertificateManager::Certificate', reason: 'DNS validation never completes', observedIn: '1.0.338' }],
  regressions: [],
});

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('fidelity writer (AC-9.1)', () => {
  it('writes JSON that validates against the schema and carries the emulator version', () => {
    const parsed = JSON.parse(toJson(report()));
    expect(reportSchema.safeParse(parsed).success).toBe(true);
    expect(parsed.emulatorVersion).toBe('1.0.338');
    expect(parsed.stacks).toHaveLength(2);
  });

  it('rejects a report without a version, with an unknown status, or without stacks', () => {
    expect(() => validateReport({ ...report(), emulatorVersion: '' })).toThrow();
    expect(() => validateReport({ ...report(), stacks: [{ name: 'a', family: 'b', status: 'maybe' }] })).toThrow();
    const { stacks: _stacks, ...withoutStacks } = report();
    expect(() => validateReport(withoutStacks)).toThrow();
  });

  it('writes Markdown with the version, the counts, expected failures with reasons, and resource types per family', () => {
    const text = toMarkdown(report());
    expect(text).toMatch(/^# AWS Emulator fidelity report: 1\.0\.338/);
    expect(text).toMatch(/Stacks: 1 pass, 1 expected-fail, 0 fail/);
    expect(text).toMatch(/## Expected failures \(known gaps\)/);
    expect(text).toMatch(/\*\*EmuWeb\*\* \(website\): Alias rejected \| null evaluateTargetHealth/);
    expect(text).toMatch(/Known gaps no family exercises/);
    expect(text).toMatch(/\*\*network\*\*: AWS::EC2::VPC/);
    expect(text).toMatch(/## Regressions\n\nNone\./);
  });

  it('escapes a pipe in a table cell', () => {
    expect(toMarkdown({ ...report(), stacks: [{ name: 'a|b', family: 'f', status: 'pass' }] })).toMatch(/\| a\\\|b \| f \| pass \|/);
  });

  it('writes <version>.json and <version>.md into the directory, creating it', () => {
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fidelity-')), 'nested');
    dirs.push(path.dirname(dir));
    const written = writeReports(report(), dir);
    expect(path.basename(written.json)).toBe('1.0.338.json');
    expect(path.basename(written.markdown)).toBe('1.0.338.md');
    expect(JSON.parse(fs.readFileSync(written.json, 'utf8')).emulatorVersion).toBe('1.0.338');
    expect(fs.readFileSync(written.markdown, 'utf8')).toMatch(/1\.0\.338/);
  });
});

describe('parseValidateArgs', () => {
  it('has defaults and reads --only, --known-gaps and --out', () => {
    expect(parseValidateArgs([]).only).toBeUndefined();
    const args = parseValidateArgs(['--only', 'network, events', '--known-gaps', 'gaps.json', '--out', 'out']);
    expect(args.only).toEqual(['network', 'events']);
    expect(path.basename(args.knownGapsFile ?? '')).toBe('gaps.json');
    expect(path.basename(args.outDir)).toBe('out');
  });

  it('rejects unknown options and missing values', () => {
    expect(() => parseValidateArgs(['--include-rds'])).toThrow(/Unknown option/);
    expect(() => parseValidateArgs(['--only'])).toThrow(/needs a value/);
  });
});

