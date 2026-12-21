/**
 * Boundary specs of the CLI side of the monetization gates (FEAT-005 T-8.11): the CLI holds no provider key, talks only to the marketplace, reads no
 * param, and says nothing about a Thonnas plan tier or price (AC-9.2, AC-9.6, AC-9.8, AC-11.6). They read the sources, so a later change that crosses the
 * line fails here.
 *
 * @usecase MonetizationFeatureGate@1.0.0
 */

import * as fs from 'fs';
import * as path from 'path';

const SRC = path.resolve(__dirname, '..', '..', '..');
const PACKAGE_JSON = path.resolve(SRC, '..', 'package.json');

// the code of this feature: the gates, the params file, the project-link gates and the commands that use them
const SCOPE = ['lib/monetization-gates', 'lib/cli-params', 'lib/project-link', 'commands/install.ts', 'commands/login', 'commands/logout', 'commands/release/release.ts', 'commands/infra/apply.ts'];

function sourcesOf(entry: string): string[] {
  const full = path.join(SRC, entry);
  if (!fs.existsSync(full)) throw new Error(`missing ${entry}`);
  if (fs.statSync(full).isFile()) return [full];
  return fs.readdirSync(full, { withFileTypes: true }).flatMap((d) => {
    if (d.name === '__tests__') return [];
    const child = path.join(entry, d.name);
    return d.isDirectory() ? sourcesOf(child) : d.name.endsWith('.ts') ? [path.join(SRC, child)] : [];
  });
}

const stripComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const files = SCOPE.flatMap(sourcesOf).map((file) => ({ file: path.relative(SRC, file).replace(/\\/g, '/'), code: stripComments(fs.readFileSync(file, 'utf8')) }));

describe('the CLI side of the monetization gates', () => {
  it('has sources to read (the scope did not move)', () => {
    expect(files.length).toBeGreaterThan(15);
  });

  it('holds no decision provider: no SDK, no provider name, no provider package in the manifest (AC-9.2)', () => {
    const pkg = JSON.parse(fs.readFileSync(PACKAGE_JSON, 'utf8'));
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies, ...pkg.optionalDependencies });
    expect(deps.filter((d) => /growthbook|openfeature|launchdarkly|flagsmith|featureprobe|unleash/i.test(d))).toEqual([]);
    for (const { file, code } of files) {
      expect({ file, hit: /growthbook|openfeature|launchdarkly|flagsmith/i.test(code) }).toEqual({ file, hit: false });
    }
  });

  it('imports nothing from the Thonnas contracts library that carries the provider port (AC-9.2)', () => {
    for (const { file, code } of files) {
      const imports = [...code.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
      expect({ file, bad: imports.filter((i) => /^@thonnas\/contracts|dynamic-params/.test(i)) }).toEqual({ file, bad: [] });
    }
  });

  it('reads no param: plan_sku and trial_days appear nowhere (AC-9.8, AC-11.6)', () => {
    for (const { file, code } of files) {
      expect({ file, hit: /plan_sku|trial_days|trialDays|planSku/.test(code) }).toEqual({ file, hit: false });
    }
  });

  it('names no Thonnas plan tier in a message, and no price of the plan (AC-11.6)', () => {
    for (const { file, code } of files) {
      expect({ file, hit: /\b(starter|developer)\b/i.test(code) }).toEqual({ file, hit: false });
      expect({ file, hit: /thonnas\s+(starter|developer|pro)\b/i.test(code) }).toEqual({ file, hit: false });
    }
  });

  it('talks to the marketplace only: the one decisions request goes to the registry URL it was given, with no body', () => {
    const client = files.find((f) => f.file === 'lib/monetization-gates/decisions-client.ts')!;
    expect(client.code).toContain('/api/v1/dynamic-params/decisions');
    expect(client.code).not.toMatch(/https?:\/\//);
    expect(client.code).not.toMatch(/body\s*:/);
    // the only headers: accept, the bearer token and the CLI platform and version
    const headerNames = [...client.code.matchAll(/\b(Accept|Authorization)\s*:/g)].map((m) => m[1].toLowerCase()).concat([...client.code.matchAll(/'(x-thonnas-[a-z-]+)'/g)].map((m) => m[1]));
    expect(new Set(headerNames)).toEqual(new Set(['accept', 'authorization', 'x-thonnas-platform', 'x-thonnas-app-version']));
  });

  it('writes no file of its own: params go only through the params store', () => {
    for (const { file, code } of files.filter((f) => f.file.startsWith('lib/monetization-gates'))) {
      expect({ file, hit: /writeFile|outputFile|writeJson|fs\.move|appendFile/.test(code) }).toEqual({ file, hit: false });
    }
  });
});

