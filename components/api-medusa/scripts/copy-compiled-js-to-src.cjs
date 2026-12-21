#!/usr/bin/env node
// @intent Medusa start/exec loads src/*.ts via ts-node+swc, which does not remap
// Node16 `.js` specifiers to `.ts`. Copy compiled module siblings only — never
// subscribers, api routes, or migration-scripts (those would register twice).
const fs = require('fs');
const path = require('path');

const fromRoot = path.join(process.cwd(), '.medusa', 'server', 'src', 'modules');
const toRoot = path.join(process.cwd(), 'src', 'modules');

if (!fs.existsSync(fromRoot)) {
  console.warn('copy-compiled-js-to-src: .medusa/server/src/modules missing; skip');
  process.exit(0);
}

function walk(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      // Medusa loads EVERY file in a module's `models/` (data models) and `migrations/` directories. A compiled `.js` next to its `.ts`
      // would register the same data model twice ("Duplicate entity names are not allowed") and the app would not boot. ts-node+swc
      // loads the `.ts` for these, so they are never copied (found in FEAT-003 refactor R1 with the spend-authorization module).
      if (ent.name === 'models' || ent.name === 'migrations') continue;
      walk(p);
      continue;
    }
    if (!ent.name.endsWith('.js')) continue;
    const dest = path.join(toRoot, path.relative(fromRoot, p));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(p, dest);
  }
}

walk(fromRoot);


