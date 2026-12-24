#!/usr/bin/env node

/**
 * Update Version Script
 * 
 * Updates the version in environment.prod.ts based on package.json version
 * Run this script before production builds to ensure version is synchronized
 */

const fs = require('fs');
const path = require('path');

// Read package.json version
const packageJsonPath = path.join(__dirname, '../package.json');
const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
const version = packageJson.version;

console.log(`Updating environment.production.ts with version: ${version}`);

// Read environment.prod.ts
const envProdPath = path.join(__dirname, '../src/environments/environment.production.ts');
let envProdContent = fs.readFileSync(envProdPath, 'utf8');

// Replace version using regex
const versionRegex = /version:\s*['"].*?['"]/;
const updatedContent = envProdContent.replace(versionRegex, `version: '${version}'`);

// Write back to file
fs.writeFileSync(envProdPath, updatedContent, 'utf8');

console.log(`✓ Updated environment.prod.ts with version: ${version}`);
console.log(`✓ Version synchronization complete`);


