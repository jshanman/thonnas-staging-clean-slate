/**
 * Host AI Provider — init bootstrap orchestrator
 *
 * The `thonnas init` host-AI flow (design §7.1): acquire/install the selected
 * provider lib → resolve declarative inputs → run the provider `init_hook` (with
 * optional auth retry prompt) → persist prefs/secrets → load the runtime and verify `isAvailable()` → write the
 * ai-ready sentinel. Any failure rolls back so the project is left **not**
 * AI-ready (AC-1.4).
 *
 * All side-effecting steps are injectable seams (`acquireLib`, `runInitHook`,
 * `loadRuntime`) so the flow is testable end-to-end against the P3 mock lib
 * without a network (Phase 3 learning L-10: reuse the loader, don't reimplement).
 */

import * as fs from 'fs-extra';
import { Logger } from '../logger';
import { PackageLoader } from '../package-loader';
import { PackageParser } from '../package-parser';
import { installLoadedLib, installLibDependencies } from '../lib-installer';
import type { SelectableAiProvider } from './selectable-providers';
import type { AiInitHookContext } from './contract';
import { writeAiReady } from './ai-ready';
import { resolveAiProviderInputs, addResolvedAiProviderInput, findPromptableSecretInput, isAuthenticationRequiredError, type ResolvedAiProviderInputs } from './init-inputs';
import {
  AUTH_METHOD_INPUT_NAME,
  PREAUTHENTICATED_AUTH_METHOD,
  PREAUTHENTICATED_AUTH_METHOD_ID,
  AiAuthMethodError,
  inferAuthMethodIdFromEnv,
  applyAuthMethodToInputSpecs,
  assertApiKeyInputPresent,
  manifestHasAuthMethods,
  readPreferredAuthMethodId,
  resolveAuthMethod,
  runCliLogin as defaultRunCliLogin,
  validateAuthMethods,
} from './init-auth-methods';
import type { AiAuthMethodSpec, AiProviderInputSpec, AiProviderManifest } from './manifest-types';
import {
  runInitHook as defaultRunInitHook,
  runVerifyHook as defaultRunVerifyHook,
} from './init-hook-runner';
import { loadAiProviderRuntime } from './runtime-loader';
import { persistAiProviderConfig, removeAiProviderConfig } from './init-persist';
import { buildProviderSecretEnv, withProviderSecretEnv, wrapRuntimeWithSecretEnv } from './provider-secrets';
import type { KeychainAdapter } from '../../config/resolution/keychain/types';
import { parsePrerequisiteError, showPrerequisiteGuidance } from './init-prerequisites';
import {
  formatInstallPreview,
  formatPostInstallPathRefreshMessage,
  prependKnownLocalBinsToPath,
  probePathCommand,
  resolveInstallSpec,
  runPrerequisiteInstall,
} from './init-prerequisite-install';

/** Thrown when init bootstrap fails (after rollback). */
export class AiBootstrapError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiBootstrapError';
  }
}

export interface AcquiredLib {
  libRoot: string;
  version: string;
}

export interface BootstrapAiProviderOptions {
  projectRoot: string;
  selected: SelectableAiProvider;
  /** Concrete version to install (default 'latest'). */
  version?: string;
  env?: NodeJS.ProcessEnv;
  /** Path to a `--input` JSON file. */
  inputFile?: string;
  ni?: boolean;
  quiet?: boolean;
  json?: boolean;
  /** Skip prerequisite install confirm (--yes-install-tools). Never runs under --ni/--json. */
  yesInstallTools?: boolean;
  /** Skip the provider's verify_hook (also THONNAS_AI_SKIP_VERIFY=1), e.g. when offline. */
  skipVerify?: boolean;
  /** Interactive prompt for an input (used when not `ni`). */
  promptInput?: (spec: AiProviderInputSpec) => Promise<string>;
  /** Interactive list when manifest.auth_methods has more than one entry. */
  promptAuthMethod?: (methods: AiAuthMethodSpec[]) => Promise<string>;
  /** Interactive confirm before showing prerequisite install guidance. */
  confirmShowPrerequisiteGuidance?: (summary: string) => Promise<boolean>;
  /** Interactive confirm before running prerequisite auto-install. */
  confirmRunPrerequisiteInstall?: () => Promise<boolean>;
}

export interface BootstrapAiProviderDeps {
  acquireLib?: (opts: BootstrapAiProviderOptions) => Promise<AcquiredLib>;
  runInitHook?: typeof defaultRunInitHook;
  runVerifyHook?: typeof defaultRunVerifyHook;
  loadRuntime?: typeof loadAiProviderRuntime;
  runPrerequisiteInstall?: typeof runPrerequisiteInstall;
  probePathCommand?: typeof probePathCommand;
  runCliLogin?: typeof defaultRunCliLogin;
  /** Overrides OS keychain selection for stored keys (tests). `null` means "no keychain". */
  keychainAdapter?: KeychainAdapter | null;
}

export interface BootstrapAiProviderResult {
  provider: string;
  version: string;
  libRoot: string;
  model: string;
}

// @intent Default lib acquisition: download + install provider and sibling @thonnas libs
async function defaultAcquireLib(opts: BootstrapAiProviderOptions): Promise<AcquiredLib> {
  const loader = new PackageLoader(opts.projectRoot);
  const loaded = await loader.loadPackage(opts.selected.package, opts.version ?? 'latest');
  const installed = await installLoadedLib(loaded, {
    projectRoot: opts.projectRoot,
    updateRootDependency: true,
  });
  // @intent Install @thonnas/* lib deps as siblings under .thonnas/libs (not node_modules)
  await installLibDependencies(loaded, {
    libRoot: installed.path,
    resolveDep: (name) => new PackageLoader(opts.projectRoot).loadPackage(name, 'latest'),
  });
  return { libRoot: installed.path, version: installed.version };
}

// @intent Read `--input` JSON, supporting flat or provider-keyed shapes
async function readInputFile(
  inputFile: string | undefined,
  providerKey: string,
): Promise<Record<string, string>> {
  if (!inputFile) return {};
  if (!(await fs.pathExists(inputFile))) {
    throw new AiBootstrapError(`--input file not found: ${inputFile}`);
  }
  let parsed: unknown;
  try {
    parsed = await fs.readJson(inputFile);
  } catch (error) {
    throw new AiBootstrapError(`Failed to parse --input JSON ${inputFile}: ${(error as Error).message}`);
  }
  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    const scoped = obj[providerKey];
    const source = scoped && typeof scoped === 'object' ? (scoped as Record<string, unknown>) : obj;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(source)) {
      if (typeof v === 'string') out[k] = v;
    }
    return out;
  }
  return {};
}

// @intent Run init hook with auth retry and optional prerequisite auto-install
async function runInitHookWithRetry(
  libRoot: string,
  manifest: AiProviderManifest,
  hookCtx: AiInitHookContext,
  resolved: ResolvedAiProviderInputs,
  options: BootstrapAiProviderOptions,
  runInitHook: NonNullable<BootstrapAiProviderDeps['runInitHook']>,
  deps: BootstrapAiProviderDeps,
): Promise<ResolvedAiProviderInputs> {
  const runInstall = deps.runPrerequisiteInstall ?? runPrerequisiteInstall;
  const probeCommand = deps.probePathCommand ?? probePathCommand;
  let current = resolved;
  const maxAttempts = options.ni ? 1 : 2;

  const runCliLogin = deps.runCliLogin ?? defaultRunCliLogin;

  // @intent After auth failure, re-offer auth_methods or fall back to API key prompt
  async function promptAndApplyAuthRecovery(
    inputs: ResolvedAiProviderInputs,
  ): Promise<ResolvedAiProviderInputs | undefined> {
    if (manifestHasAuthMethods(manifest) && !options.ni && !options.json) {
      try {
        const method = await resolveAuthMethod({
          methods: manifest.auth_methods!,
          ni: false,
          promptSelect: options.promptAuthMethod,
        });
        if (method.login_command?.length) {
          await runCliLogin({
            method,
            projectRoot: options.projectRoot,
            env: options.env,
            log: options.quiet || options.json ? undefined : (m) => Logger.info(m),
          });
          return {
            ...inputs,
            values: { ...inputs.values, [AUTH_METHOD_INPUT_NAME]: method.id },
            nonSecrets: { ...inputs.nonSecrets, [AUTH_METHOD_INPUT_NAME]: method.id },
          };
        }
        if (method.input && options.promptInput) {
          const spec =
            manifest.inputs?.find((s) => s.name === method.input) ??
            findPromptableSecretInput(manifest.inputs, inputs);
          if (!spec) return undefined;
          const value = (await options.promptInput({ ...spec, required: true })).trim();
          const next = addResolvedAiProviderInput(inputs, spec, value);
          if (spec.env_alias) {
            const env = options.env ?? process.env;
            env[spec.env_alias] = value;
            if (env !== process.env) {
              process.env[spec.env_alias] = value;
            }
          }
          return {
            ...next,
            values: { ...next.values, [AUTH_METHOD_INPUT_NAME]: method.id },
            nonSecrets: { ...next.nonSecrets, [AUTH_METHOD_INPUT_NAME]: method.id },
          };
        }
      } catch {
        return undefined;
      }
    }

    const spec = findPromptableSecretInput(manifest.inputs, inputs);
    if (!spec || !options.promptInput) return undefined;
    const value = (await options.promptInput(spec)).trim();
    const next = addResolvedAiProviderInput(inputs, spec, value);
    if (spec.env_alias) {
      const env = options.env ?? process.env;
      env[spec.env_alias] = value;
      if (env !== process.env) {
        process.env[spec.env_alias] = value;
      }
    }
    return next;
  }

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      await runInitHook(libRoot, manifest, { ...hookCtx, inputs: current.values });
      return current;
    } catch (error) {
      const message = (error as Error).message;
      const parsedPrereq = parsePrerequisiteError(message);
      if (parsedPrereq) {
        await showPrerequisiteGuidance(manifest, parsedPrereq, {
          ni: options.ni || options.json,
          quiet: options.quiet || options.json,
          confirmShowGuidance: options.json ? undefined : options.confirmShowPrerequisiteGuidance,
        });

        const prerequisite = manifest.prerequisite;
        const installSpec = resolveInstallSpec(prerequisite);
        const canOfferInstall =
          !options.ni &&
          !options.json &&
          prerequisite?.auto_install === true &&
          parsedPrereq.kind === 'path_command' &&
          installSpec !== undefined;

        if (canOfferInstall) {
          let shouldInstall = Boolean(options.yesInstallTools);
          if (!shouldInstall && options.confirmRunPrerequisiteInstall) {
            shouldInstall = await options.confirmRunPrerequisiteInstall();
          }

          if (shouldInstall) {
            const streamLog =
              options.quiet || options.json
                ? () => undefined
                : (line: string) => Logger.info(line);
            // @intent Always preview install command before subprocess (even under --quiet)
            if (!options.json) {
              Logger.info('');
              Logger.info('About to run the official installer:');
              Logger.info(`  ${formatInstallPreview(installSpec)}`);
              Logger.info('');
            }

            let exitCode: number;
            try {
              exitCode = await runInstall(installSpec, {
                env: options.env,
                log: streamLog,
              });
            } catch (installError) {
              if (!options.quiet && !options.json) {
                Logger.info(
                  `Installer failed to start: ${(installError as Error).message}`,
                );
              }
              throw error;
            }

            if (exitCode === 0) {
              const commandName = prerequisite?.command ?? parsedPrereq.target;
              // @intent Refresh PATH for in-process hook spawn after vendor install
              prependKnownLocalBinsToPath(process.env);
              if (options.env && options.env !== process.env) {
                prependKnownLocalBinsToPath(options.env);
              }
              const probeEnv = options.env ?? process.env;
              if (probeCommand(commandName, { env: probeEnv })) {
                try {
                  await runInitHook(libRoot, manifest, {
                    ...hookCtx,
                    inputs: current.values,
                  });
                  return current;
                } catch (retryError) {
                  const retryMessage = (retryError as Error).message;
                  const retryPrereq = parsePrerequisiteError(retryMessage);
                  if (retryPrereq?.kind === 'path_command') {
                    throw new AiBootstrapError(
                      formatPostInstallPathRefreshMessage(
                        commandName,
                        options.selected.key,
                      ),
                    );
                  }
                  // @intent After install, auth failures still offer auth_methods / API key once
                  if (
                    !options.ni &&
                    !options.json &&
                    isAuthenticationRequiredError(retryMessage)
                  ) {
                    const recovered = await promptAndApplyAuthRecovery(current);
                    if (recovered) {
                      current = recovered;
                      await runInitHook(libRoot, manifest, {
                        ...hookCtx,
                        inputs: current.values,
                      });
                      return current;
                    }
                  }
                  throw retryError;
                }
              }
              throw new AiBootstrapError(
                formatPostInstallPathRefreshMessage(
                  commandName,
                  options.selected.key,
                ),
              );
            } else if (!options.quiet && !options.json) {
              Logger.info(`Installer exited with code ${exitCode}.`);
            }
          }
        }

        throw error;
      }
      if (options.ni || attempt > 0 || !isAuthenticationRequiredError(message)) {
        throw error;
      }
      const recovered = await promptAndApplyAuthRecovery(current);
      if (!recovered) {
        throw error;
      }
      current = recovered;
    }
  }

  return current;
}

// @intent Orchestrate init-time host AI provider bootstrap with rollback
export async function bootstrapAiProvider(
  options: BootstrapAiProviderOptions,
  deps: BootstrapAiProviderDeps = {},
): Promise<BootstrapAiProviderResult> {
  const acquireLib = deps.acquireLib ?? defaultAcquireLib;
  const runInitHookOnly = deps.runInitHook ?? defaultRunInitHook;
  const runVerifyHook = deps.runVerifyHook ?? defaultRunVerifyHook;
  const loadRuntime = deps.loadRuntime ?? loadAiProviderRuntime;
  const { projectRoot, selected } = options;
  const skipVerify =
    Boolean(options.skipVerify) || (options.env ?? process.env).THONNAS_AI_SKIP_VERIFY === '1';
  // Credentials the provider has already answered with, so the same ones are not checked twice
  let verifiedFor: string | undefined;
  const credentialKey = (inputs: Record<string, string>): string =>
    JSON.stringify(
      Object.entries(inputs)
        .filter(([name]) => name !== AUTH_METHOD_INPUT_NAME)
        .sort(([a], [b]) => a.localeCompare(b)),
    );

  // @intent Standard verify step: let the provider prove it can answer with these credentials.
  // No verify_hook (or skipped) is a no-op. A rejected credential always throws, so the caller can
  // re-offer the auth methods. Any other failure (offline, rate limit) throws only when `strict`.
  const verifyProviderAuth = async (
    libRoot: string,
    manifest: AiProviderManifest,
    ctx: AiInitHookContext,
    strict: boolean,
  ): Promise<void> => {
    if (!manifest.verify_hook || skipVerify) return;
    const key = credentialKey(ctx.inputs);
    if (verifiedFor === key) return;
    const say = ctx.quiet || ctx.json ? undefined : (m: string) => Logger.info(m);
    say?.(`Checking that ${manifest.display_name} can answer...`);
    try {
      await runVerifyHook(libRoot, manifest, ctx);
      verifiedFor = key;
      say?.(`✓ ${manifest.display_name} answered; sign-in works.`);
    } catch (error) {
      const message = (error as Error).message;
      if (strict || isAuthenticationRequiredError(message)) throw error;
      if (!ctx.json) {
        Logger.warn(
          `Could not confirm that ${manifest.display_name} can answer: ${message}\n` +
            'Setup continues. Run "thonnas ai status --verify" to check again.',
        );
      }
    }
  };

  // @intent Init hook, then the verify step; an auth failure from either drives the same recovery
  const runInitHook: typeof defaultRunInitHook = async (libRoot, manifest, ctx) => {
    const result = await runInitHookOnly(libRoot, manifest, ctx);
    await verifyProviderAuth(libRoot, manifest, ctx, false);
    return result;
  };
  const providerKey = selected.key;

  let acquired: AcquiredLib | undefined;
  let persisted = false;
  let persistedSecretNames: string[] = [];
  const credentialDeps = { env: options.env, adapter: deps.keychainAdapter };
  // @intent FEAT-020: secret env vars set during init (hook, auth retry) must not outlive it
  const restoreEnv: Array<() => void> = [];

  const rollback = async (): Promise<void> => {
    try {
      if (persisted) {
        await removeAiProviderConfig(projectRoot, providerKey, {
          ...credentialDeps,
          secretNames: persistedSecretNames,
        });
      }
      if (acquired) await fs.remove(acquired.libRoot);
    } catch (cleanupError) {
      Logger.debug(`AI bootstrap rollback issue: ${(cleanupError as Error).message}`);
    }
  };

  try {
    if (!options.quiet) Logger.info(`Installing AI provider: ${selected.display_name}...`);
    acquired = await acquireLib(options);

    const manifestPath = `${acquired.libRoot}/thonnas-package.json`;
    const pkg = await PackageParser.parseThonnasPackage(manifestPath, { strict: false });
    const manifest = pkg.thonnas?.ai_provider;
    if (!manifest) {
      throw new AiBootstrapError(
        `Installed lib "${selected.package}" is not an ai-provider lib (no thonnas.ai_provider).`,
      );
    }

    for (const spec of manifest.inputs ?? []) {
      if (!spec.secret || !spec.env_alias) continue;
      const alias = spec.env_alias;
      for (const target of new Set([options.env ?? process.env, process.env])) {
        if (!target[alias]) restoreEnv.push(() => delete target[alias]);
      }
    }

    const inputFileValues = await readInputFile(options.inputFile, providerKey);
    let selectedAuthMethod: AiAuthMethodSpec | undefined;
    if (manifestHasAuthMethods(manifest)) {
      try {
        validateAuthMethods(manifest.auth_methods);
        // @intent FEAT-020: an explicit choice wins, then a key already in the environment, then a provider that already works
        let preferredId =
          readPreferredAuthMethodId(inputFileValues, options.env) ??
          inferAuthMethodIdFromEnv(manifest, options.env ?? process.env);
        if (!preferredId && manifest.auth_probe === 'init_hook' && manifest.init_hook) {
          try {
            const probeCtx: AiInitHookContext = {
              projectRoot,
              inputs: {},
              quiet: true,
              json: Boolean(options.json),
            };
            await runInitHookOnly(acquired.libRoot, manifest, probeCtx);
            // "Already signed in" is only claimed when the provider actually answers
            await verifyProviderAuth(acquired.libRoot, manifest, probeCtx, true);
            preferredId = PREAUTHENTICATED_AUTH_METHOD_ID;
            if (!options.quiet && !options.json) {
              Logger.info(`${manifest.display_name} is already signed in on this machine; no key is needed.`);
            }
          } catch (probeError) {
            Logger.debug(`AI auth probe did not pass: ${(probeError as Error).message}`);
          }
        }
        selectedAuthMethod = await resolveAuthMethod({
          methods: manifest.auth_methods!,
          extraMethods: [PREAUTHENTICATED_AUTH_METHOD],
          preferredId,
          ni: options.ni || options.json,
          promptSelect: options.promptAuthMethod,
        });
      } catch (error) {
        if (error instanceof AiAuthMethodError) {
          throw new AiBootstrapError(error.message);
        }
        throw error;
      }

      if (selectedAuthMethod.login_command?.length) {
        if (options.ni || options.json) {
          throw new AiBootstrapError(
            `auth_method "${selectedAuthMethod.id}" uses interactive login_command and cannot run under --ni/--json. ` +
              `Use auth_method "api_key" (or another input-based method) with --input, or run interactively.`,
          );
        }
        const runCliLogin = deps.runCliLogin ?? defaultRunCliLogin;
        try {
          await runCliLogin({
            method: selectedAuthMethod,
            projectRoot,
            env: options.env,
            log: options.quiet ? undefined : (m) => Logger.info(m),
          });
        } catch (error) {
          throw new AiBootstrapError((error as Error).message);
        }
      }
    }

    const inputSpecs = applyAuthMethodToInputSpecs(
      manifest.inputs,
      manifest.auth_methods,
      selectedAuthMethod,
    );
    let resolved = await resolveAiProviderInputs(inputSpecs, {
      env: options.env,
      inputFileValues,
      ni: options.ni,
      prompt: options.promptInput,
    });
    if (selectedAuthMethod) {
      if (selectedAuthMethod.input) {
        assertApiKeyInputPresent(selectedAuthMethod, resolved.values);
      }
      resolved = {
        ...resolved,
        values: { ...resolved.values, [AUTH_METHOD_INPUT_NAME]: selectedAuthMethod.id },
        nonSecrets: {
          ...resolved.nonSecrets,
          [AUTH_METHOD_INPUT_NAME]: selectedAuthMethod.id,
        },
      };
    }

    const hookCtx: AiInitHookContext = {
      projectRoot,
      inputs: resolved.values,
      quiet: Boolean(options.quiet),
      json: Boolean(options.json),
    };
    resolved = await runInitHookWithRetry(
      acquired.libRoot,
      manifest,
      hookCtx,
      resolved,
      options,
      runInitHook,
      deps,
    );

    const envSupplied = new Set(resolved.envSupplied ?? []);
    persistedSecretNames = Object.keys(resolved.secrets).filter((name) => !envSupplied.has(name));
    persisted = true;
    const stored = await persistAiProviderConfig(projectRoot, providerKey, resolved, credentialDeps);
    if (!options.quiet && !options.json) {
      if (stored.backend === 'os-keychain') {
        Logger.info('AI provider key stored in the OS keychain for your user account.');
      } else if (stored.backend === 'plaintext-file') {
        Logger.warn(
          'AI provider key stored in plaintext in .thonnas/ai-provider-secrets.json (gitignored) because no OS keychain is in use and THONNAS_PLAINTEXT_SECRET_FILES=1 is set.',
        );
      }
      if (stored.envSuppliedSecrets.length > 0) {
        Logger.info('AI provider key taken from your environment; it is used directly and was not stored.');
      }
    }

    // @intent FEAT-020: the key reaches the provider only while one of its calls runs
    const runEnv = options.env ?? process.env;
    for (const undo of restoreEnv.splice(0)) undo();
    const secretEnv = buildProviderSecretEnv(manifest, resolved.secrets, runEnv);
    const runtime = wrapRuntimeWithSecretEnv(
      await withProviderSecretEnv(secretEnv, () => loadRuntime(acquired!.libRoot), runEnv),
      secretEnv,
      runEnv,
    );
    const available = await runtime.isAvailable();
    if (!available) {
      throw new AiBootstrapError(
        `AI provider "${providerKey}" is not available after init (isAvailable() returned false).`,
      );
    }

    await writeAiReady(projectRoot, {
      provider: providerKey,
      version: acquired.version,
      ready_at: new Date().toISOString(),
    });

    if (!options.quiet) Logger.info(`✓ AI provider ready: ${providerKey}@${acquired.version}`);

    return {
      provider: providerKey,
      version: acquired.version,
      libRoot: acquired.libRoot,
      model: runtime.defaultModel,
    };
  } catch (error) {
    await rollback();
    if (error instanceof AiBootstrapError) throw error;
    throw new AiBootstrapError(
      `AI provider bootstrap failed for "${providerKey}": ${(error as Error).message}`,
    );
  } finally {
    for (const undo of restoreEnv.splice(0)) undo();
  }
}

