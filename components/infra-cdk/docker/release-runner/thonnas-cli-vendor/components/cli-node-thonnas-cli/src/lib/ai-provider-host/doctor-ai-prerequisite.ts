/**
 * Host AI Provider — read-only AI prerequisite checks for `thonnas doctor ai`
 *
 * Loads the active provider lib manifest and probes PATH or HTTP prerequisites
 * without init hooks, install subprocesses, or ai-ready mutation.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { PackageParser } from '../package-parser';
import { readAiReady } from './ai-ready';
import {
  probeHttpService,
  probePathCommand,
  type HttpFetchFn,
  type ProbePathCommandOptions,
} from './init-prerequisite-install';
import type {
  AiPrerequisiteKind,
  AiProviderManifest,
  AiProviderPrerequisiteSpec,
} from './manifest-types';
import { resolveInstalledLibRoot } from './runtime-loader';

export interface AiProviderPrerequisiteCheckResult {
  ok: boolean;
  kind: AiPrerequisiteKind;
  target: string;
  message?: string;
}

export interface DoctorAiPrerequisiteDeps {
  probePathCommand?: (
    command: string,
    options?: ProbePathCommandOptions,
  ) => boolean;
  probeHttpService?: (
    baseUrl: string,
    options?: { fetch?: HttpFetchFn },
  ) => Promise<boolean>;
  fetch?: HttpFetchFn;
  env?: NodeJS.ProcessEnv;
}

export interface ResolvedDoctorAiProvider {
  providerKey: string;
  libRoot: string;
  manifest: AiProviderManifest;
}

export interface ResolveDoctorAiProviderDeps {
  readAiReady?: typeof readAiReady;
  resolveLibRoot?: typeof resolveInstalledLibRoot;
  pathExists?: (p: string) => boolean;
}

// @intent Resolve http_service base URL from manifest env override or default
export function resolveHttpServiceTarget(
  prerequisite: AiProviderPrerequisiteSpec,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const envKey = prerequisite.service_url_env;
  if (envKey) {
    const fromEnv = env[envKey]?.trim();
    if (fromEnv) {
      return fromEnv.replace(/\/+$/, '');
    }
  }
  const url = prerequisite.service_url?.trim();
  return url ? url.replace(/\/+$/, '') : undefined;
}

// @intent Probe manifest prerequisite without init hook or install side effects
export async function checkAiProviderPrerequisite(
  manifest: AiProviderManifest,
  deps: DoctorAiPrerequisiteDeps = {},
): Promise<AiProviderPrerequisiteCheckResult | { error: string }> {
  const prerequisite = manifest.prerequisite;
  if (!prerequisite) {
    return { error: 'Provider manifest has no prerequisite block.' };
  }

  const probePath = deps.probePathCommand ?? probePathCommand;
  const probeHttp = deps.probeHttpService ?? probeHttpService;
  const env = deps.env ?? process.env;

  if (prerequisite.kind === 'path_command') {
    const command = prerequisite.command;
    if (!command) {
      return { error: 'path_command prerequisite is missing command.' };
    }
    const ok = probePath(command);
    return {
      ok,
      kind: 'path_command',
      target: command,
      message: ok ? undefined : `${command} CLI not found on PATH.`,
    };
  }

  const baseUrl = resolveHttpServiceTarget(prerequisite, env);
  if (!baseUrl) {
    return { error: 'http_service prerequisite is missing service_url.' };
  }
  const ok = await probeHttp(baseUrl, { fetch: deps.fetch });
  return {
    ok,
    kind: 'http_service',
    target: baseUrl,
    message: ok ? undefined : `Service not reachable at ${baseUrl}.`,
  };
}

// @intent Resolve provider key and installed lib manifest for doctor ai
export async function resolveDoctorAiProvider(
  projectRoot: string,
  providerOverride?: string,
  deps: ResolveDoctorAiProviderDeps = {},
): Promise<ResolvedDoctorAiProvider | { error: string }> {
  const readReady = deps.readAiReady ?? readAiReady;
  const libRootFn = deps.resolveLibRoot ?? resolveInstalledLibRoot;
  const exists = deps.pathExists ?? ((p: string) => fs.pathExistsSync(p));

  let providerKey = providerOverride?.trim();
  if (!providerKey) {
    const ready = readReady(projectRoot);
    if (!ready) {
      return {
        error:
          'No AI provider configured. Run thonnas ai init or pass --provider <key>.',
      };
    }
    providerKey = ready.provider;
  }

  const libRoot = libRootFn(projectRoot, providerKey);
  const manifestPath = path.join(libRoot, 'thonnas-package.json');
  if (!exists(manifestPath)) {
    return {
      error: `Installed provider lib not found: ${providerKey} (${manifestPath})`,
    };
  }

  const pkg = await PackageParser.parseThonnasPackage(manifestPath, { strict: false });
  const manifest = pkg.thonnas?.ai_provider as AiProviderManifest | undefined;
  if (!manifest) {
    return { error: `Invalid ai-provider manifest for ${providerKey}.` };
  }

  return { providerKey, libRoot, manifest };
}

