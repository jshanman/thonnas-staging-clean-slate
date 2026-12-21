#!/usr/bin/env node
import path from 'node:path';
import process from 'node:process';
import fg from 'fast-glob';
import { validateConfigFile, validateSecretsFile, validateEventsFile } from '../index';

// @intent Parse CLI arguments to determine which files to validate
const args = process.argv.slice(2);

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
  for (const file of files) {
    try {
      if (file.endsWith('thonnas-config.json')) {
        await validateConfigFile(path.resolve(file));
      } else if (file.endsWith('thonnas-secrets.json')) {
        await validateSecretsFile(path.resolve(file));
      } else if (file.endsWith('thonnas-events.json')) {
        await validateEventsFile(path.resolve(file));
      }
      console.log(`✔ Validated ${file}`);
    } catch (error) {
      failures.push(`${file}: ${(error as Error).message}`);
    }
  }

  if (failures.length > 0) {
    console.error('Metadata validation failed:\n', failures.join('\n\n'));
    process.exitCode = 1;
  }
};

run().catch((error) => {
  console.error('Unexpected validation error:', error);
  process.exitCode = 1;
});


