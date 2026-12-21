/**
 * `thonnas ai status` and `thonnas ai logout` (FEAT-020)
 *
 * Status says where the active AI provider's key is held. Logout removes the key
 * thonnas stored (OS keychain and any legacy plaintext file). Neither prints a value.
 */

import { Logger } from '../../lib/logger';
import { findThonnasProjectRoot } from '../../lib/thonnas-project-root';
import {
  describeAiCredential,
  formatAiCredentialLines,
  type AiCredentialStatus,
  type DescribeAiCredentialDeps,
} from '../../lib/ai-provider-host/ai-credential-status';
import {
  resolveDoctorAiProvider,
  type ResolveDoctorAiProviderDeps,
} from '../../lib/ai-provider-host/doctor-ai-prerequisite';
import { removeAiProviderConfig } from '../../lib/ai-provider-host/init-persist';
import { runVerifyHook } from '../../lib/ai-provider-host/init-hook-runner';
import {
  loadProviderSecretEnv,
  withProviderSecretEnv,
} from '../../lib/ai-provider-host/provider-secrets';

export interface AiCredentialCommandOptions {
  provider?: string;
  json?: boolean;
  quiet?: boolean;
  projectRoot?: string;
  /** `ai status --verify`: run the provider's verify_hook. */
  verify?: boolean;
}

/** Outcome of the provider's verify step. `unsupported`: the provider declares no verify_hook. */
export interface AiVerifyResult {
  result: 'verified' | 'failed' | 'unsupported';
  detail?: string;
}

export interface AiCredentialCommandDeps {
  resolveProvider?: typeof resolveDoctorAiProvider;
  resolveDeps?: ResolveDoctorAiProviderDeps;
  credentialDeps?: DescribeAiCredentialDeps;
  runVerifyHook?: typeof runVerifyHook;
  log?: (line: string) => void;
  logJson?: (payload: unknown) => void;
}

function outputs(options: AiCredentialCommandOptions, deps: AiCredentialCommandDeps) {
  return {
    log:
      deps.log ??
      ((line: string) => {
        if (!options.quiet && !options.json) Logger.info(line);
      }),
    logJson: deps.logJson ?? ((payload: unknown) => console.log(JSON.stringify(payload))),
  };
}

async function resolve(options: AiCredentialCommandOptions, deps: AiCredentialCommandDeps) {
  const projectRoot = options.projectRoot ?? findThonnasProjectRoot(process.cwd());
  const resolved = await (deps.resolveProvider ?? resolveDoctorAiProvider)(
    projectRoot,
    options.provider,
    deps.resolveDeps,
  );
  if ('error' in resolved) throw new Error(resolved.error);
  return { projectRoot, ...resolved };
}

// @intent Show where the AI provider key is held, never the key itself
export async function runAiStatus(
  options: AiCredentialCommandOptions = {},
  deps: AiCredentialCommandDeps = {},
): Promise<AiCredentialStatus & { verify?: AiVerifyResult }> {
  const { log, logJson } = outputs(options, deps);
  const { projectRoot, providerKey, libRoot, manifest } = await resolve(options, deps);
  const described = await describeAiCredential(projectRoot, providerKey, manifest, deps.credentialDeps);

  // @intent --verify: ask the provider for a test answer with the stored key exposed only for that call
  let verify: AiVerifyResult | undefined;
  if (options.verify) {
    if (!manifest.verify_hook) {
      verify = { result: 'unsupported' };
    } else {
      const env = deps.credentialDeps?.env ?? process.env;
      const secretEnv = await loadProviderSecretEnv(projectRoot, providerKey, manifest, {
        ...deps.credentialDeps,
        authMethodId: described.authMethod,
      });
      try {
        await withProviderSecretEnv(
          secretEnv,
          () =>
            (deps.runVerifyHook ?? runVerifyHook)(libRoot, manifest, {
              projectRoot,
              inputs: {},
              quiet: true,
              json: Boolean(options.json),
            }),
          env,
        );
        verify = { result: 'verified' };
      } catch (error) {
        verify = { result: 'failed', detail: (error as Error).message };
      }
    }
    if (verify.result === 'failed') process.exitCode = 1;
  }
  const status = verify ? { ...described, verify } : described;

  if (options.json) {
    logJson({ ok: verify?.result !== 'failed', ...status });
    return status;
  }

  log('');
  log('AI provider credential');
  log(`  Provider:      ${status.provider}`);
  if (status.authMethod) log(`  Auth method:   ${status.authMethod}`);
  for (const line of formatAiCredentialLines(status)) log(`  ${line}`);
  if (!status.keychain.available && status.keychain.reason) {
    log(`  Keychain:      not in use. ${status.keychain.reason}`);
  }
  if (status.secrets.some((entry) => entry.source === 'plaintext-file')) {
    log(
      status.keychain.available
        ? '  The plaintext file is moved into the OS keychain the next time thonnas calls the AI provider.'
        : '  The plaintext file stays in use until an OS keychain is available.',
    );
  }
  if (verify?.result === 'verified') log('  Verified:      yes, the provider answered a test prompt.');
  if (verify?.result === 'unsupported') log('  Verified:      not checked; this provider has no verify step.');
  if (verify?.result === 'failed') log(`  Verified:      NO. ${verify.detail ?? ''}`);
  return status;
}

export interface AiLogoutResult {
  provider: string;
  removed: string[];
}

// @intent Remove the stored AI provider key from the keychain and any legacy file
export async function runAiLogout(
  options: AiCredentialCommandOptions = {},
  deps: AiCredentialCommandDeps = {},
): Promise<AiLogoutResult> {
  const { log, logJson } = outputs(options, deps);
  const { projectRoot, providerKey, manifest } = await resolve(options, deps);
  const before = await describeAiCredential(projectRoot, providerKey, manifest, deps.credentialDeps);
  const names = (manifest.inputs ?? []).filter((spec) => spec.secret).map((spec) => spec.name);

  await removeAiProviderConfig(projectRoot, providerKey, {
    ...deps.credentialDeps,
    secretNames: names,
    keepPreferences: true,
  });

  const removed = before.secrets
    .filter((entry) => entry.source === 'os-keychain' || entry.source === 'plaintext-file')
    .map((entry) => entry.name);
  const result: AiLogoutResult = { provider: providerKey, removed };

  if (options.json) {
    logJson({ ok: true, ...result });
    return result;
  }

  log(
    removed.length > 0
      ? `Removed the stored key for ${providerKey} (${removed.join(', ')}).`
      : `No stored key for ${providerKey}; nothing to remove.`,
  );
  for (const entry of before.secrets) {
    if (entry.source === 'environment' && entry.envAlias) {
      log(`${entry.envAlias} is still set in your environment; thonnas does not manage it.`);
    }
  }
  const loginMethod = manifest.auth_methods?.find((m) => m.login_command?.length);
  if (loginMethod?.login_command) {
    log(
      `A session created by "${loginMethod.login_command.join(' ')}" belongs to that CLI; sign out there if you want to end it.`,
    );
  }
  return result;
}

