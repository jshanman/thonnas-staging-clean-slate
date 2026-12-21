import { describe, expect, it, jest } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { computeTemplateHashes, type TemplateHashes } from './template-hashes';

// @intent AC-6.2: templates for deployed environments are identical with and without the emulator-only changes present.
// The fixture holds the content hashes taken from the code before Phase 5 touched any stack; regenerate it only when aws-cdk-lib changes:
//   npx tsx scripts/template-hashes.ts --write src/emulator/__fixtures__/template-baseline.json   (on the code BEFORE the change you want to prove harmless)
const FIXTURE = path.join(__dirname, '__fixtures__', 'template-baseline.json');
/** Stack hashes that may differ from the baseline in the development (emulator) context only; empty unless a workaround exists. */
const DEVELOPMENT_MAY_DIFFER: string[] = ['/EmuRds']; // RdsStack with emulatorPlainPassword (US-6)
/** Families added after the baseline was taken: present now, absent from the fixture. */
const ADDED_SINCE_BASELINE = ['family:compose-host/'];

jest.setTimeout(180_000);

describe('template identity (AC-6.2)', () => {
  const baseline = JSON.parse(fs.readFileSync(FIXTURE, 'utf8')) as TemplateHashes;
  const current = computeTemplateHashes();

  it('was taken with the aws-cdk-lib version that is installed (otherwise regenerate the fixture from the pre-change code)', () => {
    expect(current.cdkLibVersion).toBe(baseline.cdkLibVersion);
  });

  it('covers every family and the deployed-environment RDS stack', () => {
    const added = Object.keys(current.hashes).filter((key) => !(key in baseline.hashes));
    expect(Object.keys(baseline.hashes).filter((key) => !(key in current.hashes))).toEqual([]);
    expect(added.every((key) => ADDED_SINCE_BASELINE.some((prefix) => key.startsWith(prefix)))).toBe(true);
    expect(Object.keys(baseline.hashes).some((key) => key.startsWith('deployed:staging/'))).toBe(true);
  });

  it('deployed-environment templates are byte-identical to the baseline', () => {
    const deployed = Object.keys(baseline.hashes).filter((key) => key.startsWith('deployed:'));
    expect(deployed.length).toBeGreaterThan(0);
    for (const key of deployed) expect([key, current.hashes[key]]).toEqual([key, baseline.hashes[key]]);
  });

  it('development templates are identical too, except the stacks a documented workaround changes', () => {
    for (const key of Object.keys(baseline.hashes).filter((k) => k.startsWith('family:'))) {
      // the exact-match list: only the stack with the workaround may differ
      if (DEVELOPMENT_MAY_DIFFER.some((allowed) => key.endsWith(allowed))) continue;
      expect([key, current.hashes[key]]).toEqual([key, baseline.hashes[key]]);
    }
  });
});

