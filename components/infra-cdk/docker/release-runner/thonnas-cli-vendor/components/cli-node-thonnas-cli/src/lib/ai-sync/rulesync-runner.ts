import * as fs from 'fs-extra';
import * as path from 'path';
import { createRequire } from 'module';
import { Logger } from '../logger';
import { aggregateRulesyncSources, RulesyncAggregationResult } from './rulesync-aggregator';
import { ensureClaudeCompatibilityReference, postProcessCursorOutput } from './rulesync-post-process';

export type RulesyncTarget = string;
export type RulesyncFeature = 'rules' | 'ignore' | 'mcp' | 'subagents' | 'commands' | 'skills' | 'hooks' | 'permissions';

export interface AiSyncOptions {
  projectRoot: string;
  targets?: RulesyncTarget[];
  profile?: 'project' | 'publisher' | 'component' | 'module';
  keepTemp?: boolean;
  dryRun?: boolean;
  check?: boolean;
  quiet?: boolean;
  rulesyncGenerate?: (options: Record<string, unknown>) => Promise<any>;
}

export interface AiSyncResult {
  aggregation: RulesyncAggregationResult;
  rulesync: any;
  targets: RulesyncTarget[];
}

const DEFAULT_FEATURES: RulesyncFeature[] = ['rules', 'ignore', 'mcp', 'commands', 'subagents', 'skills', 'hooks', 'permissions'];

export function parseRulesyncTargets(value?: string | string[]): RulesyncTarget[] | undefined {
  if (!value) return undefined;
  const rawValues = Array.isArray(value) ? value : [value];
  const targets = rawValues
    .flatMap((item) => item.split(','))
    .map((item) => item.trim())
    .filter(Boolean);
  return targets.length > 0 ? [...new Set(targets)] : undefined;
}

function getDefaultTargetsForProfile(profile?: AiSyncOptions['profile']): RulesyncTarget[] {
  switch (profile) {
    case 'publisher':
    case 'component':
    case 'module':
    case 'project':
    default:
      return ['agentsmd', 'cursor'];
  }
}

async function loadRulesync(): Promise<any> {
  try {
    // @intent Keep this as a static require so esbuild includes rulesync in the SEA bundle.
    return require('rulesync');
  } catch (error: any) {
    try {
      // @intent Resolve from this package, not cwd, so linked CLI works from any project root
      const diskRequire = createRequire(__filename);
      return diskRequire('rulesync');
    } catch (fallbackError: any) {
      throw new Error(
        `Embedded rulesync dependency could not be loaded: ${error.message}. ` +
          (fallbackError?.message ? `Fallback resolve failed: ${fallbackError.message}. ` : '') +
          'Rebuild or reinstall the Thonnas CLI package (ensure dependencies are installed).',
      );
    }
  }
}

async function stageProjectConfig(projectRoot: string, inputRoot: string): Promise<string | undefined> {
  const configPath = path.join(projectRoot, 'rulesync.jsonc');
  if (!(await fs.pathExists(configPath))) return undefined;

  const stagedConfigPath = path.join(inputRoot, 'rulesync.jsonc');
  await fs.copy(configPath, stagedConfigPath, { overwrite: true });

  const localConfigPath = path.join(projectRoot, 'rulesync.local.jsonc');
  if (await fs.pathExists(localConfigPath)) {
    await fs.copy(localConfigPath, path.join(inputRoot, 'rulesync.local.jsonc'), { overwrite: true });
  }

  return stagedConfigPath;
}

export async function runAiRulesync(options: AiSyncOptions): Promise<AiSyncResult> {
  const projectRoot = path.resolve(options.projectRoot);
  const aggregation = await aggregateRulesyncSources({
    projectRoot,
    quiet: options.quiet,
  });

  try {
    const rulesync = options.rulesyncGenerate ? { generate: options.rulesyncGenerate } : await loadRulesync();
    const targets = options.targets && options.targets.length > 0
      ? options.targets
      : getDefaultTargetsForProfile(options.profile);
    const configPath = await stageProjectConfig(projectRoot, aggregation.tempRoot);

    const result = await rulesync.generate({
      targets,
      features: DEFAULT_FEATURES,
      inputRoot: aggregation.tempRoot,
      outputRoots: [projectRoot],
      configPath,
      simulateCommands: true,
      simulateSubagents: true,
      simulateSkills: true,
      dryRun: Boolean(options.dryRun),
      check: Boolean(options.check),
      silent: true,
    });

    if (!options.dryRun && !options.check && targets.includes('cursor')) {
      await postProcessCursorOutput(projectRoot, path.join(aggregation.rulesyncRoot, 'rules'));
    }
    if (!options.dryRun && !options.check && targets.includes('agentsmd')) {
      await ensureClaudeCompatibilityReference(projectRoot);
    }

    if (!options.quiet) {
      Logger.info(
        `AI rules synced for ${targets.join(', ')} ` +
        `(${aggregation.sources.length} source root${aggregation.sources.length === 1 ? '' : 's'}).`,
      );
    }

    return { aggregation, rulesync: result, targets };
  } finally {
    if (options.keepTemp) {
      Logger.warn(`Keeping temporary rulesync workspace: ${aggregation.tempRoot}`);
    } else {
      await fs.remove(aggregation.tempRoot);
    }
  }
}

