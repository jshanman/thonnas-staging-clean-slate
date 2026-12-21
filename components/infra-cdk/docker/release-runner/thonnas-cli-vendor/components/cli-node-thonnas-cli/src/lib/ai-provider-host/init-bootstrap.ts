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
  AiAuthMethodError,
  applyAuthMethodToInputSpecs,
  assertApiKeyInputPresent,
  manifestHasAuthMethods,
  readPreferredAuthMethodId,
  resolveAuthMethod,
  runCliLogin as defaultRunCliLogin,
  validateAuthMethods,
} from './init-auth-methods';
import type { AiAuthMethodSpec, AiProviderInputSpec, AiProviderManifest } from './manifest-types';
import { runInitHook as defaultRunInitHook } from './init-hook-runner';
import { loadAiProviderRuntime } from './runtime-loader';
import { persistAiProviderConfig, removeAiProviderConfig } from './init-persist';
import { applyProviderSecretsForRuntime } from './provider-secrets';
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
  loadRuntime?: typeof loadAiProviderRuntime;
  runPrerequisiteInstall?: typeof runPrerequisiteInstall;
  probePathCommand?: typeof probePathCommand;
  runCliLogin?: typeof defaultRunCliLogin;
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
  const runInitHook = deps.runInitHook ?? defaultRunInitHook;
  const loadRuntime = deps.loadRuntime ?? loadAiProviderRuntime;
  const { projectRoot, selected } = options;
  const providerKey = selected.key;

  let acquired: AcquiredLib | undefined;
  let persisted = false;

  const rollback = async (): Promise<void> => {
    try {
      if (persisted) await removeAiProviderConfig(projectRoot, providerKey);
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

    const inputFileValues = await readInputFile(options.inputFile, providerKey);
    let selectedAuthMethod: AiAuthMethodSpec | undefined;
    if (manifestHasAuthMethods(manifest)) {
      try {
        validateAuthMethods(manifest.auth_methods);
        selectedAuthMethod = await resolveAuthMethod({
          methods: manifest.auth_methods!,
          preferredId: readPreferredAuthMethodId(inputFileValues, options.env),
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

    await persistAiProviderConfig(projectRoot, providerKey, resolved);
    persisted = true;

    await applyProviderSecretsForRuntime(projectRoot, providerKey, manifest, options.env);

    const runtime = await loadRuntime(acquired.libRoot);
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
  }
}

