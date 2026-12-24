#!/usr/bin/env node
// @intent emulator-validate: deploy every stack family (RDS and the known-gap families included) to the local AWS Emulator,
// classify each result against the known-gaps list, write the JSON and Markdown fidelity reports, and exit non-zero only for regressions.
import path from 'node:path';
import { classify, exitCodeForReport } from './fidelity-report';
import { writeReports } from './fidelity-writer';
import { runMatrix } from './deploy-matrix';
import { readEmulatorSettings } from './emulator-config';
import { loadKnownGaps } from './known-gaps';
import { formatMatrixTable } from './matrix-report';

const COMPONENT_ROOT = path.resolve(__dirname, '..', '..');

export interface ValidateArgs {
  only?: string[];
  knownGapsFile?: string;
  outDir: string;
}

// @intent Parse --only <a,b>, --known-gaps <file>, --out <dir>; reject anything else so a typo cannot silently change what is validated
export function parseValidateArgs(argv: string[]): ValidateArgs {
  const args: ValidateArgs = { outDir: path.join(COMPONENT_ROOT, 'generated', 'emulator-report') };
  const value = (i: number, flag: string): string => {
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) throw new Error(`${flag} needs a value.`);
    return next;
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--only') args.only = value(i++, arg).split(',').map((s) => s.trim()).filter(Boolean);
    else if (arg === '--known-gaps') args.knownGapsFile = path.resolve(value(i++, arg));
    else if (arg === '--out') args.outDir = path.resolve(value(i++, arg));
    else throw new Error(`Unknown option "${arg}". Supported: --only <names>, --known-gaps <file>, --out <dir>.`);
  }
  return args;
}

async function main(): Promise<number> {
  const args = parseValidateArgs(process.argv.slice(2));
  const gaps = loadKnownGaps(args.knownGapsFile);
  // The version labels the report; fail before a long run rather than after it.
  const version = readEmulatorSettings(process.env).version;
  if (!version) {
    throw new Error(
      'INFRA_AWS_EMULATOR_VERSION is missing from the emulator settings. Restart the emulator with the current start script (it publishes the installed version in endpoint.env).',
    );
  }
  const matrix = await runMatrix({ only: args.only, includeRds: true, includeKnownGaps: true });
  const report = classify({ matrix, gaps, emulatorVersion: matrix.emulatorVersion ?? version });
  const written = writeReports(report, args.outDir);
  console.log('');
  console.log(formatMatrixTable(matrix));
  const count = (status: string) => report.stacks.filter((s) => s.status === status).length;
  console.log(`\nEmulator ${report.emulatorVersion}: ${count('pass')} stacks pass, ${count('expected-fail')} expected-fail, ${count('fail')} fail.`);
  for (const line of report.regressions) console.log(`REGRESSION: ${line}`);
  console.log(`Reports: ${written.json}\n         ${written.markdown}`);
  return exitCodeForReport(report);
}

if (require.main === module) {
  main()
    .then((code) => process.exit(code))
    .catch((error) => {
      console.error(`[validate] ${error instanceof Error ? error.message : String(error)}`);
      process.exit(1);
    });
}

