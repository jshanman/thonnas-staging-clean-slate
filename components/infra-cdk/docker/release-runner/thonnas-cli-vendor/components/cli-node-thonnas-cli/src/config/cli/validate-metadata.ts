#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import fg from 'fast-glob';
import { validateConfigFile, validateSecretsFile, validateEventsFile } from '../index';
import { checkGuideVerify, type GuideVerifyFinding } from '../../lib/guide-verify';

// @intent Parse CLI arguments: --require-guide is a flag, everything else is a glob pattern
const rawArgs = process.argv.slice(2);
const requireGuide = rawArgs.includes('--require-guide');
const args = rawArgs.filter((a) => !a.startsWith('--'));

const defaultPatterns = [
  'components/**/thonnas-config.json',
  'components/**/thonnas-secrets.json',
  'components/**/thonnas-events.json',
];

const run = async (): Promise<void> => {
  const patterns = args.length > 0 ? args : defaultPatterns;
  const files = await fg(patterns, { dot: false });

  if (files.length === 0) {
    console.log('No config metadata files found for validation.');
    return;
  }

  const failures: string[] = [];
  const guideFindings: GuideVerifyFinding[] = [];
  for (const file of files) {
    try {
      if (file.endsWith('thonnas-config.json')) {
        await validateConfigFile(path.resolve(file));
      } else if (file.endsWith('thonnas-secrets.json')) {
        await validateSecretsFile(path.resolve(file));
      } else if (file.endsWith('thonnas-events.json')) {
        await validateEventsFile(path.resolve(file));
      }
      if (file.endsWith('thonnas-config.json') || file.endsWith('thonnas-secrets.json')) {
        const data = JSON.parse(await fs.readFile(path.resolve(file), 'utf-8'));
        guideFindings.push(...(await checkGuideVerify(path.resolve(file), data)));
      }
      console.log(`✔ Validated ${file}`);
    } catch (error) {
      failures.push(`${file}: ${(error as Error).message}`);
    }
  }

  // @intent Broken references always fail; uncovered user-provided values fail only with --require-guide
  const blocking = guideFindings.filter((f) => f.kind !== 'uncovered' || requireGuide);
  const advisory = guideFindings.filter((f) => !blocking.includes(f));
  const label = (f: GuideVerifyFinding) => `${path.relative(process.cwd(), f.file)}/${f.entry}: ${f.message}`;
  for (const f of blocking) console.error(`✖ ${label(f)}`);
  for (const f of advisory) console.warn(`⚠ ${label(f)}`);
  if (guideFindings.length > 0 || requireGuide) {
    console.log(`Guide/verify: ${blocking.length} error(s), ${advisory.length} warning(s)${requireGuide ? ' (--require-guide)' : ''}`);
  }

  if (failures.length > 0) {
    console.error('Metadata validation failed:\n', failures.join('\n\n'));
    process.exitCode = 1;
  }
  if (blocking.length > 0) process.exitCode = 1;
};

run().catch((error) => {
  console.error('Unexpected validation error:', error);
  process.exitCode = 1;
});

