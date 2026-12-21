import { afterEach, describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KNOWN_GAPS, gapsForFamily, loadKnownGaps, registryProblems, type KnownGap } from './known-gaps';
import { listFamilies } from './families';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const writeJson = (value: unknown): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'known-gaps-'));
  dirs.push(dir);
  const file = path.join(dir, 'gaps.json');
  fs.writeFileSync(file, JSON.stringify(value));
  return file;
};

describe('known gaps registry (AC-6.3, AC-9.2)', () => {
  it('every entry has a family or is a not-exercised limitation, a resource type, a reason and the version it was observed in', () => {
    for (const gap of KNOWN_GAPS) {
      expect(gap.resourceType).toMatch(/^(AWS|Custom)::/);
      expect(gap.reason.length).toBeGreaterThan(10);
      expect(gap.observedIn).toMatch(/^\d+\.\d+\.\d+/);
    }
  });

  it('agrees with families.ts: every family not attempted by default has an entry, and every entry names a real family', () => {
    expect(registryProblems()).toEqual([]);
  });

  it('reports a family that is not attempted by default but has no entry', () => {
    const problems = registryProblems([]);
    const notDefault = listFamilies().filter((f) => !f.attemptedByDefault).map((f) => f.name);
    for (const name of notDefault) expect(problems.join('\n')).toContain(`"${name}"`);
  });

  it('reports an entry that names an unknown family', () => {
    const entry: KnownGap = { family: 'nope', resourceType: 'AWS::X::Y', reason: 'a reason long enough', observedIn: '1.0.0' };
    expect(registryProblems([entry]).join('\n')).toContain('unknown family "nope"');
  });

  it('looks gaps up by family', () => {
    const a: KnownGap = { family: 'website', resourceType: 'AWS::A::B', reason: 'a reason long enough', observedIn: '1.0.0' };
    const b: KnownGap = { family: 'rds', resourceType: 'AWS::C::D', reason: 'a reason long enough', observedIn: '1.0.0' };
    expect(gapsForFamily([a, b], 'rds')).toEqual([b]);
    expect(gapsForFamily([a, b], 'redis')).toEqual([]);
  });

  it('loads a replacement list from a JSON file and validates its shape', () => {
    const good: KnownGap = { family: 'rds', resourceType: 'AWS::RDS::DBInstance', reason: 'a reason long enough', observedIn: '1.0.0' };
    expect(loadKnownGaps(writeJson([good]))).toEqual([good]);
    expect(() => loadKnownGaps(writeJson([{ resourceType: 'AWS::X::Y' }]))).toThrow(/must be a JSON array of known gaps/);
    expect(() => loadKnownGaps(writeJson({ not: 'an array' }))).toThrow(/must be a JSON array/);
  });

  it('without a file returns a copy of the built-in list', () => {
    const list = loadKnownGaps();
    expect(list).toEqual(KNOWN_GAPS);
    list.push({ resourceType: 'AWS::X::Y', reason: 'a reason long enough', observedIn: '1.0.0' });
    expect(loadKnownGaps()).toHaveLength(KNOWN_GAPS.length);
  });
});

