#!/usr/bin/env node
// @intent Write two altered copies of the known-gaps list for the classification runs (T-5.15): one without the website gap (a failure that is not on the list)
// and one that lists a passing family (an expected failure that now passes). Usage: tsx scripts/make-gap-variants.ts <out-dir>
import fs from 'node:fs';
import path from 'node:path';
import { KNOWN_GAPS } from '../src/emulator/known-gaps';

const outDir = process.argv[2];
if (!outDir) throw new Error('Usage: make-gap-variants.ts <out-dir>');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'gaps-without-website.json'), `${JSON.stringify(KNOWN_GAPS.filter((gap) => gap.family !== 'website'), null, 2)}\n`);
fs.writeFileSync(
  path.join(outDir, 'gaps-with-network.json'),
  `${JSON.stringify(
    [...KNOWN_GAPS, { family: 'network', resourceType: 'AWS::EC2::VPC', reason: 'a pretend gap used to prove that an expected failure that now passes is flagged', observedIn: '1.0.338' }],
    null,
    2,
  )}\n`,
);
console.log(`wrote 2 files to ${outDir} (${KNOWN_GAPS.length} built-in gaps)`);

