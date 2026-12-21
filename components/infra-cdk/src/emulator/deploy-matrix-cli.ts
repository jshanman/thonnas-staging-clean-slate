#!/usr/bin/env node
// @intent Deploy each infra-cdk stack family to the local AWS Emulator and report pass/fail per family
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_OUT_DIR, runMatrix } from './deploy-matrix';
import { exitCodeFor, formatMatrixTable, parseMatrixArgs } from './matrix-report';

async function main(): Promise<number> {
  const args = parseMatrixArgs(process.argv.slice(2));
  const report = await runMatrix(args);
  fs.mkdirSync(DEFAULT_OUT_DIR, { recursive: true });
  const resultFile = path.join(DEFAULT_OUT_DIR, 'deploy-matrix.json');
  fs.writeFileSync(resultFile, JSON.stringify(report, null, 2) + '\n');
  console.log('');
  console.log(formatMatrixTable(report));
  console.log(`\nResult file: ${resultFile}`);
  return exitCodeFor(report);
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error(`[matrix] ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });

