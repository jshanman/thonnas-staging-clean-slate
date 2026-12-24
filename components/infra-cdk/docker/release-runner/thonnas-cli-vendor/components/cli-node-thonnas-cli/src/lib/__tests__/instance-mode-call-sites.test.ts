/**
 * Guard for FEAT-016: call sites that must NOT receive the local instance name keep `instance: 'none'`.
 * These paths deploy shared infrastructure, derive config values or sync AI rules, so a stack-scoped name
 * would be wrong for them. The check is textual on purpose: it fails the moment someone drops the option.
 */

import * as fs from 'fs';
import * as path from 'path';

const SRC = path.resolve(__dirname, '..', '..');

function callSite(relative: string): string {
  const source = fs.readFileSync(path.join(SRC, relative), 'utf8');
  const start = source.indexOf('mergeThonnasScriptChildEnv(');
  expect(start).toBeGreaterThan(-1);
  const call = source.slice(start, start + 400);
  return call.slice(0, call.indexOf(');') + 2);
}

describe('call sites that opt out of the local instance', () => {
  it.each(['commands/infra/base.ts', 'lib/ai-sync/ai-sync-script-runner.ts'])("%s passes instance: 'none'", (file) => {
    expect(callSite(file)).toMatch(/instance:\s*'none'/);
  });

  // Phase 4: derivation reads the allocated ports in local development environments only (see derivationInstanceMode)
  it('config/resolution/infra-derivation-runner.ts picks the mode through derivationInstanceMode', () => {
    expect(callSite('config/resolution/infra-derivation-runner.ts')).toMatch(/instance:\s*derivationInstanceMode\(resolveEnv\)/);
  });
});

// Phase 2: allocated host ports travel in the same env as the instance name, so the sites that start,
// build and test a stack must ask for `allocate` and stop must only `read`
function allCallSites(relative: string): string[] {
  const source = fs.readFileSync(path.join(SRC, relative), 'utf8');
  const sites: string[] = [];
  let from = 0;
  for (;;) {
    const start = source.indexOf('mergeThonnasScriptChildEnv(', from);
    if (start === -1) break;
    const call = source.slice(start, start + 400);
    sites.push(call.slice(0, call.indexOf(');') + 2));
    from = start + 1;
  }
  return sites;
}

describe('call sites that receive allocated ports', () => {
  it.each(['commands/start.ts', 'commands/run.ts', 'lib/build-orchestrator.ts'])(
    "%s asks for instance: 'allocate' at every site",
    (file) => {
      const sites = allCallSites(file);
      expect(sites.length).toBeGreaterThan(0);
      for (const site of sites) expect(site).toMatch(/instance:\s*'allocate'/);
    },
  );

  it("commands/stop.ts only reads the instance and never allocates", () => {
    for (const site of allCallSites('commands/stop.ts')) expect(site).toMatch(/instance:\s*'read'/);
  });
});

