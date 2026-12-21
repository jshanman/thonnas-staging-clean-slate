import { existsSync, readFileSync, readdirSync, statSync } from 'fs';
import { dirname, join, posix, relative, sep } from 'path';

/**
 * FEAT-007 Phase 11 (T-11.7, design Section 8.6, OQ-43): the engine-free core of `tm-ecommerce` imports no engine, no sibling module and
 * nothing from the host outside `core/`. The rules run on a map of the core's files (path to text) so that each mutant is the real tree
 * with one change (the Phase 10 spec `commerce-ports.boundary.spec.ts` is the model, L-79).
 *
 * rule | what it says                                                                                              | mutants
 * [a]  | no engine package: `@medusajs/*`, `@reorderjs/*`, `stripe`, `@growthbook/*`, `medusa-core-utils`           | from, require, import(), export * from, side-effect import
 * [b]  | no relative specifier leaves `core/` (a barrel that re-exports a sibling file is the same thing)           | up-and-out import, export * from outside, import() outside
 * [c]  | no sibling module or host-common path: `tm-user*`, `tm-events-*`, `common/thonnas`, `common/redis-url`      | sibling module, host common
 * [d]  | `core/` is not empty (at least one production source file)                                                   | empty core
 * [e]  | `core/` has no `package.json` of its own, and the module `package.json` lists no engine                    | core package.json, engine dependency
 * [f]  | the module manifest (`thonnas-package.json`) lists no engine or sibling component in `dependencies` or     | engine in optionalDependencies, sibling in dependencies
 *      | `optionalDependencies` (R-10)                                                                              |
 * [g]  | no non-spec file of `core/` imports `@thonnas/contracts/testing` (the testing subpath is for specs only)  | testing import in a production file (Phase 14, T-14.2)
 *
 * Rule [f] was red on the manifest of beta.15 on purpose and turned green with T-11.12 (the manifest dropped `optionalDependencies`, after the install
 * gate: the CLI does not read them at install). The mutants of [f] run on a manifest that satisfies the rule.
 *
 * Limits: only `.ts` files under `core/` are scanned; an import hidden in a comment or a string that looks like one is still reported (the
 * regexes read text, not the syntax tree); `@nestjs/*` is not forbidden (a host decorator is not an engine).
 */

const CORE = join(__dirname, '..');
const MODULE_DIR = join(CORE, '..');
const REPO_ROOT = join(MODULE_DIR, '..', '..', '..', '..', '..');

const ENGINE = /^(@medusajs\/|@reorderjs\/|@growthbook\/|medusa-core-utils($|\/)|stripe($|\/))/;
const SIBLING = /(^|\/)(tm-user|tm-user-attribution|tm-user-count|tm-events-rabbitmq|tm-events-sns|tm-ecommerce-medusa)(\/|$)|(^|\/)common\/(thonnas|redis-url)(\/|$)/;
const ENGINE_COMPONENTS = ['@thonnas/api-medusa', '@thonnas/api-nest', '@thonnas/api-go'];
const SIBLING_MODULES = ['@thonnas/tm-user', '@thonnas/tm-user-attribution', '@thonnas/tm-user-count'];

type Tree = Map<string, string>; // path relative to core/, '/' separated (plus the two manifest keys below)
const PACKAGE_JSON = '../package.json';
const MANIFEST = '../../../../../../thonnas-package.json'; // key only; the file is REPO_ROOT/thonnas-package.json

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (name === 'node_modules' || name === 'dist') continue;
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

/** The module repository's manifest, or `{}` when this folder is installed in a host project (whose manifest says nothing about this module). */
function ownManifest(): string {
  const file = join(REPO_ROOT, 'thonnas-package.json');
  if (!existsSync(file)) return '{}';
  const text = readFileSync(file, 'utf8');
  try {
    return (JSON.parse(text) as { name?: string }).name === '@thonnas/tm-ecommerce' ? text : '{}';
  } catch {
    return '{}';
  }
}

function loadTree(): Tree {
  const tree: Tree = new Map();
  if (existsSync(CORE)) {
    for (const file of walk(CORE)) {
      if (/[.](ts|tsx|js|jsx|mjs|cjs|json)$/.test(file)) tree.set(relative(CORE, file).split(sep).join('/'), readFileSync(file, 'utf8'));
    }
  }
  tree.set(PACKAGE_JSON, readFileSync(join(MODULE_DIR, 'package.json'), 'utf8'));
  tree.set(MANIFEST, ownManifest());
  return tree;
}

const isManifestKey = (path: string) => path === PACKAGE_JSON || path === MANIFEST;
const isSpec = (path: string) => /[.]spec[.]ts$/.test(path) || path.includes('__tests__/');
// this spec names the forbidden imports as data, so it is the one file the rules do not read
const SELF = '__tests__/agnosticism.spec.ts';
const coreFiles = (tree: Tree) => [...tree.entries()].filter(([path]) => !isManifestKey(path) && path !== SELF && /[.](ts|tsx|js|jsx|mjs|cjs)$/.test(path));
const tag = (rule: string, violations: string[]) => violations.map((v) => `[${rule}] ${v}`);

/** Every module specifier a file names: `from '..'`, `require('..')`, `import('..')`, `export * from '..'`, `import '..'`. */
export function specifiers(text: string): string[] {
  const out: string[] = [];
  const patterns = [
    /\bfrom\s*['"]([^'"]+)['"]/g, // import ... from, export ... from, export * from
    /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bimport\(\s*['"`]([^'"`]+)['"`]\s*\)/g,
    /\bjest\.(?:mock|doMock|requireActual)\(\s*['"]([^'"]+)['"]/g,
    /\/\/\/\s*<reference\s+(?:path|types)=['"]([^'"]+)['"]/g,
    /(?:^|[;\n])\s*import\s*['"]([^'"]+)['"]/g, // side-effect import
  ];
  for (const re of patterns) for (const m of text.matchAll(re)) out.push(m[1]);
  return out;
}

/** Does a relative specifier from `file` (a path under core/) resolve outside core/? */
function leavesCore(file: string, specifier: string): boolean {
  if (!specifier.startsWith('.')) return false;
  const resolved = posix.normalize(posix.join(dirname(file), specifier));
  return resolved === '..' || resolved.startsWith('../');
}

const RULES: Record<string, (tree: Tree) => string[]> = {
  a: (tree) =>
    tag(
      'a',
      coreFiles(tree).flatMap(([path, text]) => specifiers(text).filter((s) => ENGINE.test(s)).map((s) => `${path} imports the engine package ${s}`)),
    ),
  b: (tree) =>
    tag(
      'b',
      coreFiles(tree).flatMap(([path, text]) => specifiers(text).filter((s) => leavesCore(path, s)).map((s) => `${path} reaches outside core/ with ${s}`)),
    ),
  c: (tree) =>
    tag(
      'c',
      coreFiles(tree).flatMap(([path, text]) => specifiers(text).filter((s) => SIBLING.test(s)).map((s) => `${path} imports the sibling or host module ${s}`)),
    ),
  d: (tree) => {
    const production = coreFiles(tree).filter(([path]) => !isSpec(path));
    return tag('d', production.length === 0 ? ['core/ has no production source file (an empty core is a violation)'] : []);
  },
  e: (tree) => {
    const v: string[] = [];
    for (const path of tree.keys()) if (!isManifestKey(path) && /(^|\/)package[.]json$/.test(path)) v.push(`${path} is a package.json inside core/`);
    const pkg = JSON.parse(tree.get(PACKAGE_JSON) ?? '{}') as Record<string, Record<string, string> | undefined>;
    for (const group of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
      for (const name of Object.keys(pkg[group] ?? {})) if (ENGINE.test(name)) v.push(`the module package.json lists the engine ${name} in ${group}`);
    }
    return tag('e', v);
  },
  g: (tree) =>
    tag(
      'g',
      coreFiles(tree)
        .filter(([path]) => !isSpec(path))
        .flatMap(([path, text]) => specifiers(text).filter((s) => /^@thonnas\/contracts\/testing(\/|$)/.test(s)).map((s) => `${path} imports the specs-only subpath ${s}`)),
    ),
  f: (tree) => {
    const manifest = JSON.parse(tree.get(MANIFEST) ?? '{}') as Record<string, Record<string, string> | undefined>;
    const v: string[] = [];
    for (const group of ['dependencies', 'optionalDependencies']) {
      for (const name of Object.keys(manifest[group] ?? {})) {
        if (ENGINE_COMPONENTS.includes(name)) v.push(`thonnas-package.json lists the engine component ${name} in ${group}`);
        else if (SIBLING_MODULES.includes(name)) v.push(`thonnas-package.json lists the sibling module ${name} in ${group}`);
        else if (/^@thonnas\/(api|dbt|web|mobile)-/.test(name)) v.push(`thonnas-package.json lists the component ${name} in ${group}`);
      }
    }
    return tag('f', v);
  },
};

type Mutant = { rule: string; name: string; base?: (tree: Tree) => void; apply: (tree: Tree) => void };

const SERVICE_FILE = 'domain/service.ts';
const SEED = 'domain/seed.ts'; // the mutants append to a core file; the file is created when the core has none yet
const append = (tree: Tree, path: string, line: string): void => void tree.set(path, `${tree.get(path) ?? ''}\n${line}\n`);
const cleanManifest = (tree: Tree): void => {
  const manifest = JSON.parse(tree.get(MANIFEST) as string) as Record<string, unknown>;
  delete manifest.optionalDependencies;
  tree.set(MANIFEST, JSON.stringify(manifest, null, 2));
};
const withManifest = (change: (manifest: Record<string, Record<string, string>>) => void) => (tree: Tree) => {
  const manifest = JSON.parse(tree.get(MANIFEST) as string) as Record<string, Record<string, string>>;
  change(manifest);
  tree.set(MANIFEST, JSON.stringify(manifest, null, 2));
};

const MUTANTS: Mutant[] = [
  { rule: 'a', name: 'engine import with from', apply: (t) => append(t, SEED, "import { Module } from '@medusajs/framework/utils';") },
  { rule: 'a', name: 'engine require', apply: (t) => append(t, SEED, "const reorder = require('@reorderjs/reorder');") },
  { rule: 'a', name: 'engine dynamic import', apply: (t) => append(t, SEED, "export const lazy = () => import('stripe');") },
  { rule: 'a', name: 'engine re-export', apply: (t) => append(t, SEED, "export * from '@growthbook/growthbook';") },
  { rule: 'a', name: 'engine side-effect import', apply: (t) => append(t, SEED, "import 'medusa-core-utils';") },
  { rule: 'a', name: 'engine import in a js file', apply: (t) => append(t, 'domain/legacy.js', "const m = require('@medusajs/framework');") },
  { rule: 'a', name: 'engine mocked with jest.mock', apply: (t) => append(t, 'domain/seed.ts', "jest.mock('@reorderjs/reorder');") },
  { rule: 'a', name: 'engine dynamic import with a template literal', apply: (t) => append(t, 'domain/seed.ts', 'export const lazy = () => import(`stripe`);') },
  { rule: 'b', name: 'import up and out of core', apply: (t) => append(t, SEED, "import { x } from '../../entitlement.auth';") },
  { rule: 'b', name: 'barrel re-exports a file outside core', apply: (t) => append(t, 'index.ts', "export * from '../../tm-ecommerce/catalog.service';") },
  { rule: 'b', name: 'dynamic import outside core', apply: (t) => append(t, 'domain/lazy.ts', "export const lazy = () => import('../../subscriptions/plan-subscription');") },
  { rule: 'c', name: 'sibling module import', apply: (t) => append(t, SEED, "import { UserAttributesService } from '@thonnas/tm-user/src/attributes';") },
  { rule: 'c', name: 'host common import', apply: (t) => append(t, SEED, "import { redisUrl } from 'src/common/redis-url';") },
  { rule: 'd', name: 'empty core', apply: (t) => { for (const path of [...t.keys()]) if (!isManifestKey(path)) t.delete(path); } },
  { rule: 'e', name: 'package.json inside core', apply: (t) => void t.set('package.json', '{"name":"core"}') },
  {
    rule: 'e',
    name: 'engine dependency in the module package.json',
    apply: (t) => {
      const pkg = JSON.parse(t.get(PACKAGE_JSON) as string) as { dependencies: Record<string, string> };
      pkg.dependencies['@medusajs/framework'] = '2.0.0';
      t.set(PACKAGE_JSON, JSON.stringify(pkg));
    },
  },
  // the same forbidden forms in a service file under a domain folder (Phase 14, T-14.2; the offers folder it first used was removed in Phase 15)
  { rule: 'a', name: 'engine import in a domain file', apply: (t) => append(t, SERVICE_FILE, "import { Module } from '@medusajs/framework/utils';") },
  { rule: 'b', name: 'import out of core from a domain file', apply: (t) => append(t, SERVICE_FILE, "import { x } from '../../../tm-ecommerce/catalog.service';") },
  { rule: 'c', name: 'sibling module import in a domain file', apply: (t) => append(t, SERVICE_FILE, "import { UserAttributesService } from '@thonnas/tm-user/src/attributes';") },
  { rule: 'g', name: 'testing subpath import in a production file', apply: (t) => append(t, SERVICE_FILE, "import { runPlanConformance } from '@thonnas/contracts/testing';") },
  { rule: 'f', name: 'engine in optionalDependencies', base: cleanManifest, apply: withManifest((m) => void (m.optionalDependencies = { '@thonnas/api-medusa': '0.1.29' })) },
  { rule: 'f', name: 'sibling in dependencies', base: cleanManifest, apply: withManifest((m) => void (m.dependencies = { ...m.dependencies, '@thonnas/tm-user': '0.1.0' })) },
];

/** A clean core for the mutants when the real core is still empty or incomplete: one engine-free file plus a clean manifest. */
function baseline(real: Tree, mutant: Mutant): Tree {
  const tree: Tree = new Map(real);
  if (coreFiles(tree).filter(([p]) => !isSpec(p)).length === 0) tree.set('domain/clean.ts', "export const clean = 1;\n");
  mutant.base?.(tree);
  return tree;
}

describe('tm-ecommerce core agnosticism (T-11.7, R-1..R-7, R-10)', () => {
  const real = loadTree();

  describe.each(['a', 'b', 'c', 'd', 'e', 'g'])('rule [%s] on the real tree', (rule) => {
    it('passes', () => {
      expect(RULES[rule](real)).toEqual([]);
    });
  });

  // Green since T-11.12: the manifest no longer lists the engine components (install gate: oq38.md and install-gate.md).
  it('rule [f] on the real tree passes', () => {
    expect(RULES.f(real)).toEqual([]);
  });

  it('lists exactly the mutants the table names', () => {
    expect(MUTANTS.map((m) => `${m.rule} ${m.name}`)).toEqual([
      'a engine import with from',
      'a engine require',
      'a engine dynamic import',
      'a engine re-export',
      'a engine side-effect import',
      'a engine import in a js file',
      'a engine mocked with jest.mock',
      'a engine dynamic import with a template literal',
      'b import up and out of core',
      'b barrel re-exports a file outside core',
      'b dynamic import outside core',
      'c sibling module import',
      'c host common import',
      'd empty core',
      'e package.json inside core',
      'e engine dependency in the module package.json',
      'a engine import in a domain file',
      'b import out of core from a domain file',
      'c sibling module import in a domain file',
      'g testing subpath import in a production file',
      'f engine in optionalDependencies',
      'f sibling in dependencies',
    ]);
  });

  it('rule [g] allows the testing subpath in a spec file', () => {
    const tree: Tree = new Map(real);
    tree.set('domain/service-conformance.spec.ts', "import { runPlanConformance } from '@thonnas/contracts/testing';\n");
    expect(RULES.g(tree)).toEqual([]);
  });

  describe('specifiers', () => {
    it('reads every import form', () => {
      const text = [
        "import a from 'one';",
        "import { b } from \"two\";",
        "export * from 'three';",
        "const c = require('four');",
        "const d = () => import('five');",
        "import 'six';",
        "jest.mock('seven');",
        'const e = () => import(`eight`);',
        '/// <reference path="nine" />',
      ].join('\n');
      expect(specifiers(text).sort()).toEqual(['eight', 'five', 'four', 'nine', 'one', 'seven', 'six', 'three', 'two']);
    });
    it('knows which relative specifiers leave core', () => {
      expect(leavesCore('domain/a.ts', './b')).toBe(false);
      expect(leavesCore('domain/a.ts', '../index')).toBe(false);
      expect(leavesCore('domain/a.ts', '../../x')).toBe(true);
      expect(leavesCore('a.ts', '../x')).toBe(true);
      expect(leavesCore('a.ts', '@thonnas/contracts')).toBe(false);
    });
  });

  describe('mutants', () => {
    it.each(MUTANTS.map((m) => [`fails a ${m.name} [${m.rule}]`, m] as const))('%s', (_title, mutant) => {
      const start = baseline(real, mutant);
      // the mutant starts from a tree the rule accepts, so the violation is the mutant's and nothing else
      if (mutant.rule !== 'f') expect(RULES[mutant.rule](start)).toEqual([]);
      else expect(RULES.f(start)).toEqual([]);
      const tree: Tree = new Map(start);
      mutant.apply(tree);
      const violations = RULES[mutant.rule](tree);
      expect(violations.length).toBeGreaterThan(0);
      expect(violations.every((v) => v.startsWith(`[${mutant.rule}] `))).toBe(true);
      process.stdout.write(`[mutant ${mutant.rule}] ${mutant.name}: ${violations[0]}\n`);
    });
  });
});

