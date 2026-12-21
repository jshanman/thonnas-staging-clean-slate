/**
 * What `thonnas doctor` reports about machine-wide libs (FEAT-017 Phase 5, AC-7.1).
 *
 * Read-only and advisory: it takes no lock, writes nothing that remains, and never throws; every read problem becomes a
 * finding. Only an unreadable manifest is a failure. Missing, edited, stale or not-yet-applied outputs are warnings with a hint.
 *
 * @usecase GlobalLibSync@1.0.0
 */
import * as fs from 'fs-extra';
import * as path from 'path';
import { discoverLibs } from '../discovery';
import { assertGlobalRootIsolatedInTests, getGlobalRoot } from '../thonnas-paths';
import { readGlobalAiPrefs } from './global-ai-prefs';
import { resolveGlobalTargets } from './ai-sync-passes';
import {
  listGlobalBackups,
  readGlobalSyncManifest,
  resolveGlobalOutputPath,
  runGlobalSync,
  sha256File,
  type GlobalSyncManifest,
} from './global-sync';

export type GlobalOutputState = 'ok' | 'missing' | 'edited' | 'stale' | 'unapplied' | 'conflict' | 'orphaned' | 'unconfirmed' | 'unsafe';

export interface GlobalDoctorOutput {
  path: string;
  tool: string;
  feature: string;
  sourceLib?: string;
  state: GlobalOutputState;
}

export interface GlobalDoctorReport {
  root: string;
  libs: Array<{ key: string; version: string }>;
  manifest: {
    status: 'none' | 'ok' | 'incomplete' | 'untrusted';
    path: string;
    lastRun?: string;
    reason?: string;
  };
  outputs: GlobalDoctorOutput[];
  outOfDate: { checked: boolean; reason?: string; files: Array<{ path: string; state: GlobalOutputState }> };
  backups: Array<{ name: string; files: number }>;
  hints: string[];
  warnings: string[];
  /** Only an unreadable or unsupported manifest fails the doctor run. */
  failed: boolean;
}

export interface GlobalDoctorOptions {
  /** The thonnas project the doctor runs in: its lib keys win over machine-wide copies, as in `ai sync`. */
  projectRoot?: string | null;
  /** `doctor --components/--modules` scopes the run to project packages: no global section. */
  scoped?: boolean;
  /** Run the sync in check mode to find stale and not-yet-applied outputs (default true; `doctor --no-global-check` turns it off). */
  checkOutOfDate?: boolean;
  /** Test seam. */
  runCheck?: typeof runGlobalSync;
}

const MAX_BACKUPS_SHOWN = 10;

// @intent Tool and feature come from the home-relative output path, e.g. `.claude/commands/x.md`
function describePath(relative: string): { tool: string; feature: string } {
  const [dir, feature] = relative.replace(/\\/g, '/').split('/');
  return { tool: (dir ?? '').replace(/^\./, ''), feature: feature ?? '' };
}

// @intent Remove only the scratch directories this process's check created (the sync names them render-<time>-<pid>), never another sync's
async function removeNewScratch(root: string, before: Set<string>, existed: boolean): Promise<void> {
  const tmp = path.join(root, '.thonnas', 'tmp');
  try {
    for (const name of await fs.readdir(tmp).catch(() => [] as string[])) {
      if (!before.has(name) && name.endsWith(`-${process.pid}`)) await fs.remove(path.join(tmp, name));
    }
    if (!existed && (await fs.readdir(tmp).catch(() => ['x'])).length === 0) await fs.rmdir(tmp);
  } catch {
    // best effort: a leftover scratch directory is harmless and swept by the next sync
  }
}

async function classifyRecorded(
  root: string,
  output: GlobalSyncManifest['outputs'][number],
  installed: Set<string>,
): Promise<GlobalOutputState> {
  let absolute: string;
  try {
    absolute = await resolveGlobalOutputPath(root, output.path);
  } catch {
    return 'unsafe';
  }
  if (output.sourceLib && !installed.has(output.sourceLib)) return 'orphaned';
  if (!output.sha256) return 'unconfirmed';
  try {
    if (!(await fs.pathExists(absolute))) return 'missing';
    return (await sha256File(absolute)) === output.sha256 ? 'ok' : 'edited';
  } catch {
    return 'unsafe';
  }
}

// @usecase GlobalLibSync@1.0.0
// @intent Collect the machine-wide state for doctor; null when there is nothing global to report (AC-7.1)
export async function collectGlobalDoctorReport(options: GlobalDoctorOptions = {}): Promise<GlobalDoctorReport | null> {
  if (options.scoped) return null;
  let root: string;
  try {
    assertGlobalRootIsolatedInTests();
    root = path.resolve(getGlobalRoot());
  } catch {
    return null; // under tests without an isolated root: silent, the real home is never read
  }

  const warnings: string[] = [];
  let libs: Array<{ key: string; version: string }> = [];
  try {
    libs = (await discoverLibs(root)).map((lib) => ({ key: lib.key, version: lib.version })).sort((a, b) => a.key.localeCompare(b.key));
  } catch (error) {
    warnings.push(`Could not list the machine-wide libs: ${(error as Error).message}`);
  }
  const read = await readGlobalSyncManifest(root);
  const manifestPath = path.join(root, '.thonnas', 'global-sync-manifest.json');
  if (libs.length === 0 && !read.untrusted && !(read.manifest && read.manifest.outputs.length > 0)) return null;

  const report: GlobalDoctorReport = {
    root,
    libs,
    manifest: { status: 'none', path: manifestPath },
    outputs: [],
    outOfDate: { checked: false, files: [] },
    backups: [],
    hints: [],
    warnings,
    failed: false,
  };
  const hints = new Set<string>();

  if (read.untrusted) {
    report.manifest = { status: 'untrusted', path: manifestPath, reason: read.untrusted };
    report.failed = true;
    hints.add('The global sync manifest cannot be trusted: fix or delete it, then run `thonnas ai sync` (existing files are treated as yours and backed up).');
  } else if (read.manifest) {
    report.manifest = {
      status: read.manifest.status === 'incomplete' ? 'incomplete' : 'ok',
      path: manifestPath,
      lastRun: read.manifest.lastRun,
    };
    if (read.manifest.status === 'incomplete') {
      hints.add('The last global sync was interrupted (incomplete manifest): run `thonnas ai sync` to finish it.');
    }
  }

  // ---- what the last sync recorded versus what is on disk
  const installed = new Set(libs.map((lib) => lib.key));
  const recorded = new Map<string, GlobalDoctorOutput>();
  for (const output of read.manifest?.outputs ?? []) {
    const entry: GlobalDoctorOutput = {
      path: output.path,
      ...describePath(output.path),
      ...(output.sourceLib ? { sourceLib: output.sourceLib } : {}),
      state: await classifyRecorded(root, output, installed),
    };
    recorded.set(output.path, entry);
    report.outputs.push(entry);
  }

  // ---- out of date against the sources: the sync in check mode (render to scratch, compare, delete the scratch)
  // The user-level preferences decide whether and for which tools `ai sync` applies global libs; doctor judges against the same rules
  const prefs = await readGlobalAiPrefs(root).catch(() => ({ warnings: [] as string[] }) as Awaited<ReturnType<typeof readGlobalAiPrefs>>);
  warnings.push(...prefs.warnings);
  const globalPassDisabled = prefs.enabled === false;

  if (options.checkOutOfDate !== false && libs.length > 0 && !read.untrusted && !globalPassDisabled) {
    const runCheck = options.runCheck ?? runGlobalSync;
    const tmp = path.join(root, '.thonnas', 'tmp');
    const existed = await fs.pathExists(tmp);
    const before = new Set(existed ? await fs.readdir(tmp).catch(() => [] as string[]) : []);
    try {
      let excludeLibKeys: string[] = [];
      if (options.projectRoot) {
        excludeLibKeys = (await discoverLibs(options.projectRoot)).map((lib) => lib.key);
      }
      const result = await runCheck({
        check: true,
        quiet: true,
        targets:
          read.manifest?.targets && read.manifest.targets.length > 0
            ? read.manifest.targets
            : resolveGlobalTargets(undefined, prefs.targets).targets,
        excludeLibKeys,
      });
      report.outOfDate.checked = true;
      for (const file of result.files ?? []) {
        if (file.action === 'unchanged') continue;
        const known = recorded.get(file.relative ?? '');
        let state: GlobalOutputState;
        if (known) {
          if (known.state === 'ok') known.state = 'stale';
          state = known.state;
        } else {
          // an unrecorded path that already exists with other content is the user's own file: the next sync backs it up and replaces it
          state = file.action === 'update' ? 'conflict' : 'unapplied';
          const entry: GlobalDoctorOutput = {
            path: file.relative,
            ...describePath(file.relative),
            ...(file.sourceLib ? { sourceLib: file.sourceLib } : {}),
            state,
          };
          recorded.set(file.relative, entry);
          report.outputs.push(entry);
        }
        report.outOfDate.files.push({ path: file.relative, state });
      }
    } catch (error) {
      const reason = (error as Error).message;
      report.outOfDate = { checked: false, files: [], reason };
      warnings.push(`Could not check whether the global output is out of date: ${reason}`);
    } finally {
      await removeNewScratch(root, before, existed);
    }
  } else if (options.checkOutOfDate === false) {
    report.outOfDate.reason = 'skipped by --no-global-check';
  } else if (globalPassDisabled) {
    report.outOfDate.reason = 'the global pass is turned off by the preference ai.global.enabled';
  } else if (libs.length === 0) {
    report.outOfDate.reason = 'no machine-wide libs installed';
  } else {
    report.outOfDate.reason = 'the manifest cannot be trusted';
  }

  // ---- backups
  try {
    report.backups = (await listGlobalBackups(root)).slice(0, MAX_BACKUPS_SHOWN);
  } catch (error) {
    warnings.push(`Could not list the backups: ${(error as Error).message}`);
  }

  // ---- hints
  const states = new Set(report.outputs.map((output) => output.state));
  if (states.has('missing') || states.has('stale') || states.has('unapplied') || states.has('unconfirmed')) {
    hints.add('Run `thonnas ai sync` to write missing, out-of-date or new global outputs.');
  }
  if (states.has('conflict')) {
    hints.add('A file of yours already exists where a global lib wants to write; the next `thonnas ai sync` backs it up and replaces it. Rename or remove it first to keep it.');
  }
  if (states.has('edited')) {
    hints.add('Edited outputs are left alone by sync cleanup; `thonnas ai sync` backs them up before replacing them.');
  }
  if (states.has('orphaned')) {
    hints.add('Outputs of libs that are no longer installed are cleaned by the next `thonnas ai sync` outside a project, or by `thonnas lib remove <key> -g`.');
  }
  if (states.has('unsafe')) {
    hints.add('Some manifest paths fail the safety check and were not read; delete the manifest and run `thonnas ai sync` if this is unexpected.');
  }
  if (report.backups.length > 0) {
    hints.add(`To restore a file from a backup, copy it back from ${path.join(root, '.thonnas', 'backups', '<run>')} (the path inside a run is relative to your home directory).`);
  }
  report.hints = [...hints];
  return report;
}

