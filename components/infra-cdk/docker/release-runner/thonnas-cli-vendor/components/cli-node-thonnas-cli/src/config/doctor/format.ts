import type { DoctorReport, DoctorResult, VerifyStatus } from './types';

// @intent Render a DoctorReport; input is the report only, so no value can leak through here

const GLYPH: Record<VerifyStatus, string> = {
  pass: '✔',
  fail: '✖',
  unverified: '?',
  missing: '✖',
  skipped: '-',
  untrusted: '!',
};

// @intent Stable machine output: schemaVersion, env, results, summary (no values)
export function formatJson(report: DoctorReport): string {
  return JSON.stringify(report, null, 2);
}

function line(r: DoctorResult): string {
  const parts = [`  ${GLYPH[r.status]} ${r.name} [${r.status}]`];
  if (r.message) parts.push(`— ${r.message}`);
  let out = parts.join(' ');
  if ((r.status === 'fail' || r.status === 'missing') && r.guide) out += `\n      Guide: ${r.guide}`;
  return out;
}

// @intent Human output: scripts that will run first (so trust is informed), then results by scope, then totals
export function formatTerminal(report: DoctorReport): string {
  const out: string[] = [`Config doctor — env: ${report.env}`];
  const scripts = new Map<string, string>();
  for (const r of report.results) {
    if (r.verifyScript) scripts.set(r.verifyScript, r.scope);
  }
  if (scripts.size > 0) {
    out.push('', 'Verify scripts:');
    for (const [script, scope] of scripts) out.push(`  ${scope}: ${script}`);
  }
  const byScope = new Map<string, DoctorResult[]>();
  for (const r of report.results) byScope.set(r.scope, [...(byScope.get(r.scope) ?? []), r]);
  for (const [scope, results] of byScope) {
    out.push('', scope);
    for (const r of results) out.push(line(r));
  }
  if (report.results.length === 0) out.push('', 'No user-provided values to check.');
  const s = report.summary;
  out.push(
    '',
    `Summary: ${s.pass} pass, ${s.fail} fail, ${s.missing} missing, ${s.unverified} unverified, ${s.untrusted} untrusted, ${s.skipped} skipped`,
  );
  return out.join('\n');
}

