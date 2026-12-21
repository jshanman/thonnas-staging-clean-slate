#!/usr/bin/env node
// @intent Print (or write with --write <file>) the content hashes of the synthesized templates; see src/emulator/template-hashes.ts
import fs from 'node:fs';
import { computeTemplateHashes } from '../src/emulator/template-hashes';

const result = computeTemplateHashes();
const json = `${JSON.stringify(result, null, 2)}\n`;
const writeIndex = process.argv.indexOf('--write');
if (writeIndex >= 0 && process.argv[writeIndex + 1]) {
  fs.writeFileSync(process.argv[writeIndex + 1], json);
  console.log(`wrote ${Object.keys(result.hashes).length} hashes (aws-cdk-lib ${result.cdkLibVersion}) to ${process.argv[writeIndex + 1]}`);
} else {
  process.stdout.write(json);
}

