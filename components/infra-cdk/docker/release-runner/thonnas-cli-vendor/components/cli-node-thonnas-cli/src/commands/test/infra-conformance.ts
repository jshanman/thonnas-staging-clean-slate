/**
 * `thonnas test infra-conformance --provider <key> [--strategy thonnas-beacon]` (FEAT-010 phase 3, US-12): runs the offline conformance suite
 * of a strategy against an installed infra provider. Never calls a cloud API; exits 1 when any check fails and prints which one.
 *
 * @usecase Project@1.0.0
 * @action run_conformance
 */

import * as fs from 'fs-extra';
import { Logger } from '../../lib/logger';
import { ProjectLinkStore } from '../../lib/project-link/project-link-store';
import { BeaconContext, SENTINEL_SECRET, beaconChecks, makeWorkDir, spawnExec } from '../../lib/infra-conformance/beacon-checks';
import { allPassed, formatReport, runChecks } from '../../lib/infra-conformance/runner';
import { BeaconHooks } from '../infra/beacon-hooks';

export interface InfraConformanceOptions {
  provider: string;
  strategy?: string;
  root?: string;
  json?: boolean;
}

const SUPPORTED = ['thonnas-beacon'];

// @intent Run the checks of one strategy against one provider; returns false when any check failed
export async function runInfraConformance(options: InfraConformanceOptions): Promise<boolean> {
  const strategy = (options.strategy ?? 'thonnas-beacon').replace(/^infra\./, '');
  if (!SUPPORTED.includes(strategy)) throw new Error(`Unknown strategy "${options.strategy}". Supported: ${SUPPORTED.join(', ')}.`);
  const root = options.root ?? ProjectLinkStore.getRoot();
  const providers = await new BeaconHooks({}).listProviders(root, options.provider);
  const provider = providers[0];
  const workDir = await makeWorkDir();
  try {
    const context: BeaconContext = {
      target: {
        key: provider.componentKey,
        directory: provider.directory,
        commands: {
          beaconProvision: provider.commandPrefixes.beaconProvision,
          beaconTrigger: provider.commandPrefixes.beaconTrigger,
          beaconDeprovision: provider.commandPrefixes.beaconDeprovision,
        },
        beacon: provider.beacon,
      },
      exec: spawnExec,
      sentinelSecret: SENTINEL_SECRET,
      workDir,
    };
    const results = await runChecks(beaconChecks(), context, [SENTINEL_SECRET]);
    if (options.json) process.stdout.write(`${JSON.stringify({ provider: provider.componentKey, strategy: `infra.${strategy}`, passed: allPassed(results), checks: results })}\n`);
    else Logger.info(formatReport(`Conformance of ${provider.componentKey} to infra.${strategy} (offline tier)`, results));
    return allPassed(results);
  } finally {
    await fs.remove(workDir);
  }
}

