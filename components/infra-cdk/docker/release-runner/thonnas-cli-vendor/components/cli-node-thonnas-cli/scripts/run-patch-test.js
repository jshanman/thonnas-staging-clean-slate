#!/usr/bin/env node

const { execSync } = require('child_process');

console.log('Running patch-applier tests...\n');

try {
  const output = execSync('npm test -- patch-applier.test.ts', {
    encoding: 'utf-8',
    stdio: 'pipe',
    cwd: __dirname
  });
  console.log(output);
  console.log('\n✅ Tests passed!');
} catch (error) {
  console.error('Test output:');
  console.error(error.stdout);
  console.error('\nError output:');
  console.error(error.stderr);
  console.error('\n❌ Tests failed');
  process.exit(1);
}


