/**
 * `thonnas doctor ai` — read-only AI provider prerequisite check
 */

import { Command } from 'commander';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { applyGlobalOutputOptions } from '../../lib/cli-output-options';
import { GlobalOptions } from '../../lib/types';
import {
  checkAiProviderPrerequisite,
  resolveDoctorAiProvider,
  type AiProviderPrerequisiteCheckResult,
  type DoctorAiPrerequisiteDeps,
  type ResolveDoctorAiProviderDeps,
} from '../../lib/ai-provider-host/doctor-ai-prerequisite';
import {
  formatPrerequisiteGuidance,
  type ParsedPrerequisiteError,
} from '../../lib/ai-provider-host/init-prerequisites';
import type { AiProviderManifest } from '../../lib/ai-provider-host/manifest-types';
import {
  describeAiCredential,
  formatAiCredentialLines,
  type AiCredentialStatus,
} from '../../lib/ai-provider-host/ai-credential-status';

export interface DoctorAiResult {
  ok: boolean;
  provider: string;
  prerequisite: {
    kind: AiProviderPrerequisiteCheckResult['kind'];
    target: string;
    ok: boolean;
    message?: string;
  };
  /** Where the provider key is held (FEAT-020); informational, never the key itself. */
  credential?: Pick<AiCredentialStatus, 'authMethod' | 'keychain' | 'secrets'>;
}

export interface DoctorAiCommandOptions {
  provider?: string;
  json?: boolean;
  quiet?: boolean;
  projectRoot?: string;
}

export interface DoctorAiCommandDeps {
  resolveDoctorAiProvider?: typeof resolveDoctorAiProvider;
  checkAiProviderPrerequisite?: typeof checkAiProviderPrerequisite;
  resolveDeps?: ResolveDoctorAiProviderDeps;
  checkDeps?: DoctorAiPrerequisiteDeps;
  describeAiCredential?: typeof describeAiCredential;
  log?: (line: string) => void;
  logJson?: (payload: unknown) => void;
  /** Required user-facing lines (bypasses --quiet); defaults to Logger.important */
  guidanceLog?: (line: string) => void;
  exit?: (code: number) => never;
}

// @intent Print human-readable prerequisite status table
function printHumanResult(
  providerKey: string,
  check: AiProviderPrerequisiteCheckResult,
  log: (line: string) => void,
): void {
  const status = check.ok ? 'pass' : 'fail';
  log('');
  log('AI provider prerequisite check');
  log(`  Provider:      ${providerKey}`);
  log(`  Kind:          ${check.kind}`);
  log(`  Target:        ${check.target}`);
  log(`  Status:        ${status}`);
  if (check.message) {
    log(`  Detail:        ${check.message}`);
  }
}

// @intent Print manifest-based fix suggestions on prerequisite failure
function printGuidanceOnFail(
  manifest: AiProviderManifest,
  check: AiProviderPrerequisiteCheckResult,
  options: { json?: boolean },
  guidanceLog: (line: string) => void,
): void {
  if (options.json) return;

  const parsed: ParsedPrerequisiteError = {
    kind: check.kind,
    target: check.target,
    message: check.message ?? 'Prerequisite check failed.',
  };
  guidanceLog('');
  guidanceLog('Suggested fixes:');
  for (const line of formatPrerequisiteGuidance(manifest.prerequisite, parsed, {
    context: 'doctor',
  })) {
    guidanceLog(line);
  }
}

// @intent Describe where the key is held; a failure here never fails the prerequisite check
async function credentialFor(
  projectRoot: string,
  providerKey: string,
  manifest: AiProviderManifest,
  deps: DoctorAiCommandDeps,
): Promise<DoctorAiResult['credential']> {
  try {
    const status = await (deps.describeAiCredential ?? describeAiCredential)(
      projectRoot,
      providerKey,
      manifest,
    );
    return { authMethod: status.authMethod, keychain: status.keychain, secrets: status.secrets };
  } catch (error) {
    Logger.debug(`AI credential status unavailable: ${(error as Error).message}`);
    return undefined;
  }
}

// @intent Run read-only doctor ai check and format output
export async function runDoctorAi(
  options: DoctorAiCommandOptions,
  deps: DoctorAiCommandDeps = {},
): Promise<DoctorAiResult | { error: string }> {
  const projectRoot = options.projectRoot ?? process.cwd();
  const resolveFn = deps.resolveDoctorAiProvider ?? resolveDoctorAiProvider;
  const checkFn = deps.checkAiProviderPrerequisite ?? checkAiProviderPrerequisite;

  const resolved = await resolveFn(projectRoot, options.provider, deps.resolveDeps);
  if ('error' in resolved) {
    return resolved;
  }

  const check = await checkFn(resolved.manifest, deps.checkDeps);
  if ('error' in check) {
    return check;
  }

  return {
    ok: check.ok,
    provider: resolved.providerKey,
    prerequisite: {
      kind: check.kind,
      target: check.target,
      ok: check.ok,
      message: check.message,
    },
    credential: await credentialFor(projectRoot, resolved.providerKey, resolved.manifest, deps),
  };
}

// @intent Execute doctor ai command with exit codes and optional JSON output
export async function executeDoctorAi(
  options: DoctorAiCommandOptions,
  deps: DoctorAiCommandDeps = {},
): Promise<void> {
  const json = options.json ?? false;
  const quiet = options.quiet ?? false;
  const log =
    deps.log ??
    ((line: string) => {
      if (!quiet && !json) Logger.info(line);
    });
  const logJson = deps.logJson ?? ((payload: unknown) => console.log(JSON.stringify(payload)));
  const guidanceLog = deps.guidanceLog ?? ((line: string) => Logger.important(line));
  const exit = deps.exit ?? ((code: number) => process.exit(code));

  const projectRoot = options.projectRoot ?? process.cwd();
  const resolveFn = deps.resolveDoctorAiProvider ?? resolveDoctorAiProvider;
  const checkFn = deps.checkAiProviderPrerequisite ?? checkAiProviderPrerequisite;

  const resolved = await resolveFn(projectRoot, options.provider, deps.resolveDeps);
  if ('error' in resolved) {
    if (json) {
      logJson({ ok: false, error: resolved.error });
    } else {
      OutputFormatter.error(resolved.error);
    }
    exit(1);
    return;
  }

  const check = await checkFn(resolved.manifest, deps.checkDeps);
  if ('error' in check) {
    if (json) {
      logJson({ ok: false, provider: resolved.providerKey, error: check.error });
    } else {
      OutputFormatter.error(check.error);
    }
    exit(1);
    return;
  }

  const result: DoctorAiResult = {
    ok: check.ok,
    provider: resolved.providerKey,
    prerequisite: {
      kind: check.kind,
      target: check.target,
      ok: check.ok,
      message: check.message,
    },
    credential: await credentialFor(projectRoot, resolved.providerKey, resolved.manifest, deps),
  };

  if (json) {
    logJson(result);
  } else {
    printHumanResult(resolved.providerKey, check, log);
    if (result.credential) {
      for (const line of formatAiCredentialLines({ provider: resolved.providerKey, ...result.credential })) {
        log(`  ${line}`);
      }
    }
    if (!check.ok) {
      printGuidanceOnFail(resolved.manifest, check, { json }, guidanceLog);
    }
  }

  if (!result.ok) {
    exit(1);
  }
}

// @intent Register doctor ai subcommand under thonnas doctor
export function registerDoctorAiCommand(doctorCmd: Command, program: Command): void {
  doctorCmd
    .command('ai')
    .description('Check AI provider vendor prerequisites (read-only)')
    .option(
      '--provider <key>',
      'Provider lib key override (e.g. ai-provider-cursor)',
    )
    .action(async (cmdOptions: { provider?: string }) => {
      try {
        const globalOpts = program.opts<GlobalOptions>();
        applyGlobalOutputOptions({
          json: globalOpts.json,
          quiet: globalOpts.quiet,
        });
        await executeDoctorAi({
          provider: cmdOptions.provider,
          json: globalOpts.json,
          quiet: globalOpts.quiet,
        });
      } catch (error: unknown) {
        OutputFormatter.error(
          'Doctor AI command failed',
          error instanceof Error ? error : undefined,
        );
        process.exit(1);
      }
    })
    .addHelpText(
      'after',
      `
Examples:
  # Check prerequisite for the active AI provider
  $ thonnas doctor ai

  # Check a specific provider lib
  $ thonnas doctor ai --provider ai-provider-ollama

  # JSON output for CI
  $ thonnas doctor ai --json
`,
    );
}

