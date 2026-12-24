/**
 * `scripts/ai-sync.sh` discovery + execution for `thonnas ai sync`.
 *
 * Mirrors the existing `scripts/build.sh` / `scripts/setup.sh` convention in
 * `build-orchestrator.ts`: any lib, component, or module may drop a fixed
 * script at this path and the CLI runs it automatically — no manifest
 * declaration needed. Unlike build/setup, `ai-sync.sh` has no env variant
 * (ai sync isn't env-scoped) and isn't ordered by build tiers, since each
 * script only needs to run once per `ai sync`, independent of the others.
 *
 * A script that needs the full project's component/module/lib layout should
 * shell out to `thonnas discover` itself (consistent with the old, now-dead
 * `prompt-manifest.ts`'s approach) rather than expect the host to hand it one.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { spawn } from 'child_process';
import { DiscoveredComponent, DiscoveredLib, DiscoveredModule } from '../discovery';
import { mergeThonnasScriptChildEnv } from '../thonnas-script-env';
import { Logger } from '../logger';

const AI_SYNC_SCRIPT = 'scripts/ai-sync.sh';

export interface AiSyncScriptUnit {
  /** Absolute path to the component/module/lib root. */
  path: string;
  /** Absolute path to its scripts/ai-sync.sh. */
  scriptPath: string;
  /** Label for logging (component/lib key, or "component:module"). */
  label: string;
}

async function getAiSyncScriptPath(unitPath: string): Promise<string | null> {
  const scriptPath = path.join(unitPath, AI_SYNC_SCRIPT);
  return (await fs.pathExists(scriptPath)) ? scriptPath : null;
}

function libLabel(lib: DiscoveredLib): string {
  return lib.key || path.basename(lib.path);
}

// @intent Discover every lib/component/module with scripts/ai-sync.sh, libs first
export async function discoverAiSyncScriptUnits(
  libs: DiscoveredLib[],
  components: DiscoveredComponent[],
  modules: DiscoveredModule[],
): Promise<AiSyncScriptUnit[]> {
  const units: AiSyncScriptUnit[] = [];

  for (const lib of [...libs].sort((a, b) => libLabel(a).localeCompare(libLabel(b)))) {
    const scriptPath = await getAiSyncScriptPath(lib.path);
    if (scriptPath) units.push({ path: lib.path, scriptPath, label: libLabel(lib) });
  }

  for (const component of components) {
    const key = path.basename(component.path);
    const scriptPath = await getAiSyncScriptPath(component.path);
    if (scriptPath) units.push({ path: component.path, scriptPath, label: key });
  }

  for (const mod of modules) {
    const scriptPath = await getAiSyncScriptPath(mod.path);
    if (scriptPath) {
      units.push({
        path: mod.path,
        scriptPath,
        label: `${mod.parentComponent}:${path.basename(mod.path)}`,
      });
    }
  }

  return units;
}

// @intent Run one ai-sync.sh with standard Thonnas script env; stream output unless quiet
function runBashScript(scriptPath: string, opts: { cwd: string; env: NodeJS.ProcessEnv; quiet: boolean }): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('bash', [scriptPath], {
      cwd: opts.cwd,
      env: opts.env,
      stdio: opts.quiet ? ['ignore', 'ignore', 'pipe'] : 'inherit',
    });
    let stderr = '';
    if (opts.quiet) {
      child.stderr?.on('data', (chunk: Buffer | string) => {
        stderr += String(chunk);
      });
    }
    child.on('error', reject);
    child.on('close', (code: number | null) => {
      if (code === 0) {
        resolve();
      } else {
        reject(
          new Error(
            `scripts/ai-sync.sh exited with code ${code ?? 'null'}${stderr ? `:\n${stderr.trim()}` : '.'}`,
          ),
        );
      }
    });
  });
}

// @intent Run each discovered ai-sync.sh in order, before rulesync sources are copied
export async function runAiSyncScripts(
  projectRoot: string,
  units: AiSyncScriptUnit[],
  options: { quiet: boolean } = { quiet: false },
): Promise<void> {
  if (units.length === 0) return;
  const env = await mergeThonnasScriptChildEnv(projectRoot, { instance: 'none' });

  for (const unit of units) {
    if (!options.quiet) {
      Logger.info(`Running scripts/ai-sync.sh for ${unit.label}...`);
    }
    await runBashScript(unit.scriptPath, { cwd: unit.path, env, quiet: options.quiet });
  }
}

