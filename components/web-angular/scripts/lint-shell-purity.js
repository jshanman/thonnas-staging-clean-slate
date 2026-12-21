#!/usr/bin/env node

const fs = require('node:fs');
const path = require('node:path');

const TEXT_EXTENSIONS = new Set(['.ts', '.html']);
const MODULE_IMPORT_PATTERN = /from\s+['"][^'"]*(?:modules\/tm-|@thonnas\/tm-)|import\s*\(\s*['"][^'"]*(?:modules\/tm-|@thonnas\/tm-)/;
const HTML_MODULE_SYMBOL_PATTERN = /\btm-[a-z0-9-]+\b/i;

// @intent Walk source trees deterministically for shell purity checks.
function walkFiles(directory) {
  if (!fs.existsSync(directory)) {
    return [];
  }

  const entries = fs.readdirSync(directory, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));
  const files = [];

  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkFiles(entryPath));
    } else if (entry.isFile()) {
      files.push(entryPath);
    }
  }

  return files;
}

// @intent Identify shell files that must stay module-agnostic.
function isShellFile(filePath, appRoot) {
  const relativePath = path.relative(appRoot, filePath).replace(/\\/g, '/');

  if (relativePath.startsWith('modules/')) {
    return false;
  }

  if (relativePath === 'bootstrap/installed-modules.ts') {
    return false;
  }

  if (relativePath.includes('/generated/') || relativePath.includes('.generated.')) {
    return false;
  }

  return TEXT_EXTENSIONS.has(path.extname(filePath));
}

// @intent Report shell files that reference concrete marketplace modules.
function lintShellPurity(options = {}) {
  const projectRoot = options.projectRoot || path.resolve(__dirname, '..');
  const appRoot = options.appRoot || path.join(projectRoot, 'src', 'app');
  const violations = [];

  for (const filePath of walkFiles(appRoot)) {
    if (!isShellFile(filePath, appRoot)) {
      continue;
    }

    const content = fs.readFileSync(filePath, 'utf8');
    const relativePath = path.relative(projectRoot, filePath).replace(/\\/g, '/');

    if (MODULE_IMPORT_PATTERN.test(content)) {
      violations.push(`${relativePath}: imports a concrete tm-* module`);
    }

    if (path.extname(filePath) === '.html' && HTML_MODULE_SYMBOL_PATTERN.test(content)) {
      violations.push(`${relativePath}: names a concrete tm-* module in shell HTML`);
    }
  }

  return violations;
}

// @intent Run shell purity lint as a CLI with non-zero failures.
function main() {
  const violations = lintShellPurity();

  if (violations.length > 0) {
    console.error('Shell purity violations found:');
    for (const violation of violations) {
      console.error(`- ${violation}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log('Shell purity check passed.');
}

if (require.main === module) {
  main();
}

module.exports = {
  lintShellPurity
};

