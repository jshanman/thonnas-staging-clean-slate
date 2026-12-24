// @intent Write the fidelity report as JSON (machine-readable, validated) and Markdown (for people), both labelled with the emulator version (AC-9.1)
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { FidelityReport } from './fidelity-report';

const stackSchema = z.object({
  name: z.string().min(1),
  family: z.string().min(1),
  status: z.enum(['pass', 'fail', 'expected-fail']),
  expectedFailReason: z.string().optional(),
  failingResource: z.string().optional(),
  message: z.string().optional(),
  upstreamIssue: z.string().optional(),
});

const familySchema = z.object({
  name: z.string().min(1),
  status: z.enum(['pass', 'fail', 'expected-fail', 'regression', 'not-attempted']),
  stacks: z.array(z.string()),
  resourceTypes: z.array(z.string()),
  note: z.string().optional(),
});

const gapSchema = z.object({
  family: z.string().optional(),
  resourceType: z.string().min(1),
  reason: z.string().min(1),
  observedIn: z.string().min(1),
  upstreamIssue: z.string().optional(),
});

/** The design's report schema, plus the fields the spikes showed are needed (families, resource types, regressions). */
export const reportSchema = z.object({
  emulatorVersion: z.string().min(1),
  generatedAt: z.string().min(1),
  cdkVersion: z.string().optional(),
  endpoint: z.string().optional(),
  stacks: z.array(stackSchema),
  families: z.array(familySchema),
  gapsNotExercised: z.array(gapSchema),
  regressions: z.array(z.string()),
});

export function validateReport(value: unknown): FidelityReport {
  return reportSchema.parse(value) as FidelityReport;
}

export const toJson = (report: FidelityReport): string => `${JSON.stringify(validateReport(report), null, 2)}\n`;

const cell = (text: string | undefined): string => (text ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

export function toMarkdown(report: FidelityReport): string {
  const count = (status: string) => report.stacks.filter((s) => s.status === status).length;
  const lines: string[] = [];
  lines.push(`# AWS Emulator fidelity report: ${report.emulatorVersion}`);
  lines.push('');
  lines.push(`- Emulator version: **${report.emulatorVersion}**`);
  lines.push(`- Generated: ${report.generatedAt}`);
  if (report.cdkVersion) lines.push(`- aws-cdk CLI: ${report.cdkVersion}`);
  lines.push(`- Stacks: ${count('pass')} pass, ${count('expected-fail')} expected-fail, ${count('fail')} fail`);
  lines.push(`- Regressions: ${report.regressions.length}`);
  lines.push('');
  lines.push('## Families');
  lines.push('');
  lines.push('| Family | Status | Stacks | Resource types created |');
  lines.push('|---|---|---|---|');
  for (const family of report.families) {
    lines.push(`| ${cell(family.name)} | ${family.status} | ${cell(family.stacks.join(', '))} | ${family.resourceTypes.length} |`);
  }
  lines.push('');
  lines.push('## Stacks');
  lines.push('');
  lines.push('| Stack | Family | Status | Detail |');
  lines.push('|---|---|---|---|');
  for (const stack of report.stacks) {
    const detail = stack.status === 'pass' ? '' : [stack.failingResource, stack.message].filter(Boolean).join(': ');
    lines.push(`| ${cell(stack.name)} | ${cell(stack.family)} | ${stack.status} | ${cell(detail)} |`);
  }
  const expected = report.stacks.filter((s) => s.status === 'expected-fail');
  lines.push('');
  lines.push('## Expected failures (known gaps)');
  lines.push('');
  if (expected.length === 0 && report.gapsNotExercised.length === 0) lines.push('None.');
  for (const stack of expected) {
    lines.push(`- **${stack.name}** (${stack.family}): ${stack.expectedFailReason ?? 'known gap'}${stack.failingResource ? ` Failing resource: ${stack.failingResource}.` : ''}${stack.upstreamIssue ? ` Upstream: ${stack.upstreamIssue}` : ''}`);
  }
  if (report.gapsNotExercised.length > 0) {
    lines.push('');
    lines.push('### Known gaps no family exercises');
    lines.push('');
    for (const gap of report.gapsNotExercised) lines.push(`- ${gap.resourceType}: ${gap.reason} (observed in ${gap.observedIn})`);
  }
  lines.push('');
  lines.push('## Regressions');
  lines.push('');
  if (report.regressions.length === 0) lines.push('None.');
  for (const line of report.regressions) lines.push(`- ${line}`);
  lines.push('');
  lines.push('## Resource types created per family');
  lines.push('');
  for (const family of report.families) {
    lines.push(`- **${family.name}**: ${family.resourceTypes.length > 0 ? family.resourceTypes.join(', ') : '(none recorded)'}${family.note ? ` (${family.note})` : ''}`);
  }
  lines.push('');
  return lines.join('\n');
}

/** Write <dir>/<version>.json and <dir>/<version>.md; returns both paths. */
export function writeReports(report: FidelityReport, dir: string): { json: string; markdown: string } {
  const safeVersion = report.emulatorVersion.replace(/[^0-9A-Za-z._-]/g, '_');
  fs.mkdirSync(dir, { recursive: true });
  const json = path.join(dir, `${safeVersion}.json`);
  const markdown = path.join(dir, `${safeVersion}.md`);
  fs.writeFileSync(json, toJson(report));
  fs.writeFileSync(markdown, toMarkdown(report));
  return { json, markdown };
}

