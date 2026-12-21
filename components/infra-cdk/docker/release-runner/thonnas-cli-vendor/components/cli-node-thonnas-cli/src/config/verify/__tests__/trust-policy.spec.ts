import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { confirmTrust, type TrustCandidate } from '../trust-policy';
import { loadTrust } from '../trust';

let root: string;
let candidate: TrustCandidate;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'verify-policy-'));
  const abs = path.join(root, 'v.js');
  await fs.writeFile(abs, 'process.exit(0)');
  candidate = { key: 'pkg:v.js', packageLabel: 'pkg', script: 'v.js', absPath: abs };
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('confirmTrust', () => {
  it('prompts once, lists package and script, and persists a yes', async () => {
    const prompt = jest.fn(async (_m: string) => 'y');
    const lines: string[] = [];
    const allowed = await confirmTrust([candidate], { projectRoot: root, prompt, log: (l) => lines.push(l) });
    expect(allowed.has('pkg:v.js')).toBe(true);
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(lines.join('\n')).toContain('pkg: v.js');
    expect(Object.keys(await loadTrust(root))).toEqual(['pkg:v.js']);
    // second call: already trusted, no prompt
    prompt.mockClear();
    await confirmTrust([candidate], { projectRoot: root, prompt, log: () => undefined });
    expect(prompt).not.toHaveBeenCalled();
  });
  it('leaves the script untrusted on any other answer', async () => {
    const allowed = await confirmTrust([candidate], { projectRoot: root, prompt: async () => '', log: () => undefined });
    expect(allowed.size).toBe(0);
    expect(await loadTrust(root)).toEqual({});
  });
  it('trusts everything under --yes without prompting', async () => {
    const prompt = jest.fn(async (_m: string) => 'n');
    const allowed = await confirmTrust([candidate], { projectRoot: root, yes: true, prompt });
    expect(allowed.has('pkg:v.js')).toBe(true);
    expect(prompt).not.toHaveBeenCalled();
  });
  it('never prompts or trusts when non-interactive without --yes', async () => {
    const prompt = jest.fn(async (_m: string) => 'y');
    const allowed = await confirmTrust([candidate], { projectRoot: root, nonInteractive: true, prompt });
    expect(allowed.size).toBe(0);
    expect(prompt).not.toHaveBeenCalled();
  });
  it('re-asks after the script changes', async () => {
    await confirmTrust([candidate], { projectRoot: root, yes: true });
    await fs.writeFile(candidate.absPath, 'process.exit(1)');
    const allowed = await confirmTrust([candidate], { projectRoot: root, nonInteractive: true });
    expect(allowed.size).toBe(0);
  });
});

