#!/usr/bin/env node
/**
 * Merges `dependencies` / `devDependencies` from npm fragment manifests into the
 * component root `package.json`:
 * - `src/modules/<module>/package.json` when present
 * - `src/common/package.json` when present (shared Nest utilities under `src/common/`)
 *
 * Thonnas metadata stays in `thonnas-package.json`; npm-only deps live in these fragments.
 *
 * Runs automatically via `preinstall` (plain Node, no ts-node/devDependencies -- it has to run
 * before `npm ci` installs anything, including ts-node itself). Also safe to run manually after
 * adding or changing fragment requirements: `npm run deps:aggregate`.
 *
 * Keys already present on the component root win (fragments keep their own
 * file: paths for local tests). Conflicting values for a *new* package name
 * across fragments abort with an error.
 *
 * @todo This exact script is now duplicated verbatim in api-medusa
 * (components/api-medusa/scripts/aggregate-thonnas-npm-deps.cjs) -- same merge logic, same
 * fragment convention, just a copy-paste port. Extract it into a shared library any
 * JavaScript/TypeScript component or module can depend on (e.g. a `@thonnas/*` npm package or a
 * lib under `.thonnas/libs/`) instead of each new host component re-copying this file. Port
 * once a third component needs it, or sooner if the two existing copies drift.
 */
const fs = require('fs');
const path = require('path');

function listModuleDirs(modulesDir) {
  if (!fs.existsSync(modulesDir)) {
    return [];
  }
  return fs
    .readdirSync(modulesDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => path.join(modulesDir, e.name));
}

function mergeSlice(target, incoming, sourceLabel, field, rootSlice) {
  if (!incoming) {
    return;
  }
  for (const [pkg, ver] of Object.entries(incoming)) {
    if (rootSlice[pkg] !== undefined) {
      continue;
    }
    const existing = target[pkg];
    if (existing !== undefined && existing !== ver) {
      throw new Error(`npm ${field} conflict for "${pkg}": "${existing}" vs "${ver}" (${sourceLabel})`);
    }
    target[pkg] = ver;
  }
}

function mergeFragment(fragmentPath, cwd, mergedDeps, mergedDev, rootDeps, rootDev) {
  const raw = JSON.parse(fs.readFileSync(fragmentPath, 'utf-8'));
  const label = path.relative(cwd, fragmentPath);
  mergeSlice(mergedDeps, raw.dependencies, label, 'dependencies', rootDeps);
  mergeSlice(mergedDev, raw.devDependencies, label, 'devDependencies', rootDev);
}

function collectFragmentPaths(cwd) {
  const modulesDir = path.join(cwd, 'src', 'modules');
  const paths = [];

  for (const modDir of listModuleDirs(modulesDir)) {
    const p = path.join(modDir, 'package.json');
    if (fs.existsSync(p)) {
      paths.push(p);
    }
  }

  const commonFragment = path.join(cwd, 'src', 'common', 'package.json');
  if (fs.existsSync(commonFragment)) {
    paths.push(commonFragment);
  }

  return paths;
}

function aggregateThonnasNpmDeps() {
  const cwd = process.cwd();
  const rootPkgPath = path.join(cwd, 'package.json');
  const rootPkg = JSON.parse(fs.readFileSync(rootPkgPath, 'utf-8'));

  const rootDeps = { ...(rootPkg.dependencies ?? {}) };
  const rootDev = { ...(rootPkg.devDependencies ?? {}) };
  const mergedDeps = {};
  const mergedDev = {};

  const fragmentPaths = collectFragmentPaths(cwd);
  for (const fragmentPath of fragmentPaths) {
    mergeFragment(fragmentPath, cwd, mergedDeps, mergedDev, rootDeps, rootDev);
  }

  rootPkg.dependencies = { ...rootPkg.dependencies, ...mergedDeps };
  rootPkg.devDependencies = { ...rootPkg.devDependencies, ...mergedDev };

  fs.writeFileSync(rootPkgPath, `${JSON.stringify(rootPkg, null, 2)}\n`, 'utf-8');
  console.log(`Merged npm dependencies from ${fragmentPaths.length} fragment package.json file(s) into package.json`);
}

if (require.main === module) {
  aggregateThonnasNpmDeps();
}

module.exports = { aggregateThonnasNpmDeps };

