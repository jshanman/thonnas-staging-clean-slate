import path from 'node:path';
import { normalizeVerify } from '../../lib/guide-verify';
import { groupVerifyTargets } from '../verify/group';
import { runVerifyScript, type VerifyRequest, type VerifyRunResult } from '../verify/runner';
import { confirmTrust } from '../verify/trust-policy';
import { trustKey } from '../verify/trust';

// @intent After `config setup` has stored an env's values, offer to run each entered value's verify script (AC-3.3)

export interface TrackedValue {
  name: string;
  kind: 'secret' | 'config';
  /** Component label shown to the user. */
  scope: string;
  /** Directory of the declaring package; verify scripts resolve against it. */
  packageDir: string;
  verify?: unknown;
  value: string;
  /** Component instance the entry belongs to (instances of one component never share a verify run). */
  instanceKey?: string;
  /** True when the user typed or supplied the value in this run (existing values are not re-verified). */
  entered: boolean;
  /** Persist a replacement value (used when the user retries after a failed verify). */
  store(value: string): Promise<void>;
}

export interface VerifyAfterSetupContext {
  env: string;
  projectRoot: string;
  prompt?: ((message: string) => Promise<string>) & { close?: () => void };
  nonInteractive?: boolean;
  /** True when the prompt reads from the real terminal; then CI and a missing TTY also disable prompting. */
  promptIsTerminal?: boolean;
  log?: (line: string) => void;
  run?: (request: VerifyRequest) => Promise<VerifyRunResult>;
}

const MAX_RETRIES = 5;

// @intent Offer verify once per script; a failure never discards the stored value (retry replaces it, continue keeps it)
export async function verifyEnteredValues(tracked: TrackedValue[], ctx: VerifyAfterSetupContext): Promise<void> {
  const log = ctx.log ?? ((line: string) => console.log(line));
  const run = ctx.run ?? runVerifyScript;
  const candidates = tracked.filter((t) => t.entered && normalizeVerify(t.verify));
  if (candidates.length === 0) return;
  const noTerminal = ctx.promptIsTerminal === true && (Boolean(process.env.CI) || !process.stdin.isTTY);
  if (ctx.nonInteractive || noTerminal || !ctx.prompt) {
    log('Verify skipped (non-interactive). Run `thonnas config doctor` to verify these values.');
    return;
  }

  const byId = new Map(candidates.map((t, i) => [String(i), t]));
  const groups = groupVerifyTargets(
    candidates.map((t, i) => ({ id: String(i), packageDir: t.packageDir, instanceKey: t.instanceKey, verify: t.verify })),
  );

  for (const group of groups) {
    const members = group.memberIds.map((id) => byId.get(id)!);
    const abs = path.resolve(group.packageDir, group.script);
    const key = trustKey(ctx.projectRoot, group.packageDir, group.script);
    const answer = (await ctx.prompt(`Run verify for ${members.map((m) => m.name).join(', ')} now? [Y/n] `)).trim().toLowerCase();
    if (answer === 'n' || answer === 'no') continue;

    const trusted = await confirmTrust(
      [{ key, packageLabel: members[0].scope, script: group.script, absPath: abs }],
      { projectRoot: ctx.projectRoot, prompt: ctx.prompt, log },
    );
    if (!trusted.has(key)) {
      log(`Skipped: verify script ${group.script} is not trusted.`);
      continue;
    }

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
      const siblings = tracked.filter((t) => t.packageDir === group.packageDir && t.instanceKey === group.instanceKey);
      const expectedHash = trusted.get(key);
      const result = await run({
        expectedHash,
        packageDir: group.packageDir,
        script: group.script,
        name: members[0].name,
        env: ctx.env,
        projectRoot: ctx.projectRoot,
        values: Object.fromEntries(siblings.map((s) => [s.name, s.value])),
        secretValues: siblings.filter((s) => s.kind === 'secret').map((s) => s.value),
        timeoutSeconds: group.timeoutSeconds,
      });
      if (result.status === 'pass') {
        log(`✔ ${members.map((m) => m.name).join(', ')}: ${result.message}`);
        break;
      }
      log(`${result.status === 'fail' ? '✖' : '?'} ${members.map((m) => m.name).join(', ')} [${result.status}]: ${result.message}`);
      if (attempt === MAX_RETRIES) break;
      const choice = (await ctx.prompt('Retry with new value(s), or continue and keep what you entered? [r/C] ')).trim().toLowerCase();
      if (choice !== 'r' && choice !== 'retry') break;
      for (const m of members) {
        const next = (await ctx.prompt(`New value for ${m.name} (Enter keeps the current one): `)).trim();
        if (next) {
          m.value = next;
          await m.store(next);
        }
      }
    }
  }
}

