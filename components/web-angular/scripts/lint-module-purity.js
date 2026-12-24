#!/usr/bin/env node

const fs = require('node:fs');
const path = require('node:path');

const IMPORT_PATTERN = /\b(?:import|export)\b(?:[\s\S]*?\bfrom\s*)?['"]([^'"]+)['"]/g;
const MODULE_NAME_PATTERN = /^tm-[a-z0-9-]+$/;

// @intent Walk module source files deterministically for purity checks.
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
    } else if (entry.isFile() && path.extname(entryPath) === '.ts') {
      files.push(entryPath);
    }
  }

  return files;
}

// @intent Convert package dependency keys into local tm-* module names.
function toModuleName(packageName) {
  return packageName.replace(/^@thonnas\//, '');
}

// @intent Read direct and optional module dependencies from package metadata.
function readAllowedDependencies(moduleRoot) {
  const manifestPath = path.join(moduleRoot, 'thonnas-package.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const dependencyKeys = [
    ...Object.keys(manifest.dependencies || {}),
    ...Object.keys(manifest.optionalDependencies || {})
  ];

  return new Set(dependencyKeys.map(toModuleName).filter((name) => MODULE_NAME_PATTERN.test(name)));
}

// @intent Extract the referenced tm-* module from an import source path.
function getReferencedModule(importSource) {
  const normalized = importSource.replace(/\\/g, '/');

  if (normalized.startsWith('@thonnas/tm-')) {
    return toModuleName(normalized.split('/').slice(0, 2).join('/'));
  }

  const parts = normalized.split('/');
  return parts.find((part) => MODULE_NAME_PATTERN.test(part)) || null;
}

// @intent Report cross-module imports without declared package dependencies.
function lintModulePurity(options = {}) {
  const projectRoot = options.projectRoot || path.resolve(__dirname, '..');
  const modulesRoot = options.modulesRoot || path.join(projectRoot, 'src', 'app', 'modules');
  const violations = [];

  if (!fs.existsSync(modulesRoot)) {
    return violations;
  }

  const moduleNames = fs.readdirSync(modulesRoot)
    .filter((name) => MODULE_NAME_PATTERN.test(name))
    .sort();

  for (const moduleName of moduleNames) {
    const moduleRoot = path.join(modulesRoot, moduleName);
    const allowedDependencies = readAllowedDependencies(moduleRoot);

    for (const filePath of walkFiles(moduleRoot)) {
      const content = fs.readFileSync(filePath, 'utf8');
      const relativePath = path.relative(projectRoot, filePath).replace(/\\/g, '/');
      let match;

      while ((match = IMPORT_PATTERN.exec(content)) !== null) {
        const referencedModule = getReferencedModule(match[1]);
        if (!referencedModule || referencedModule === moduleName) {
          continue;
        }

        if (!allowedDependencies.has(referencedModule)) {
          violations.push(
            `${relativePath}: imports ${referencedModule} without declaring @thonnas/${referencedModule}`
          );
        }
      }
    }
  }

  return violations;
}

// @intent Run module purity lint as a CLI with non-zero failures.
function main() {
  const violations = lintModulePurity();

  if (violations.length > 0) {
    console.error('Module purity violations found:');
    for (const violation of violations) {
      console.error(`- ${violation}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log('Module purity check passed.');
}

if (require.main === module) {
  main();
}

module.exports = {
  lintModulePurity
};

