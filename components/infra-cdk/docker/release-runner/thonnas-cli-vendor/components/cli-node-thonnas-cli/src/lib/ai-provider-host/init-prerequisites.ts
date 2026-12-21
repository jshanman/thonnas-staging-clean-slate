/**
 * Host AI Provider — init prerequisite guidance (Phase 1)
 *
 * Parses machine-readable prerequisite errors from provider init hooks and prints
 * vendor setup instructions declared on the lib manifest. Provider-agnostic: all
 * URLs and steps live in thonnas-package.json, not the CLI.
 */

import { Logger } from '../logger';
import type { AiProviderPrerequisiteSpec, AiProviderManifest } from './manifest-types';

export const PREREQUISITE_ERROR_PREFIX = 'THONNAS_AI_PREREQ:';

export interface ParsedPrerequisiteError {
  kind: 'path_command' | 'http_service';
  target: string;
  message: string;
}

export interface PrerequisiteGuidanceOptions {
  ni?: boolean;
  quiet?: boolean;
  /** Interactive confirm before printing full guidance (Phase 1). */
  confirmShowGuidance?: (summary: string) => Promise<boolean>;
  /** Output lines (test seam). */
  log?: (line: string) => void;
}

export type PrerequisiteGuidanceContext = 'init' | 'doctor';

export interface FormatPrerequisiteGuidanceOptions {
  context?: PrerequisiteGuidanceContext;
}

// @intent Format machine-readable prerequisite errors (pipe delimiter for URLs)
export function formatPrerequisiteError(
  kind: 'path_command' | 'http_service',
  target: string,
  detail: string,
): string {
  return `${PREREQUISITE_ERROR_PREFIX}${kind}|${target}|${detail}`;
}

// @intent Parse THONNAS_AI_PREREQ-prefixed errors from init hooks
export function parsePrerequisiteError(message: string): ParsedPrerequisiteError | undefined {
  const idx = message.indexOf(PREREQUISITE_ERROR_PREFIX);
  if (idx >= 0) {
    const payload = message.slice(idx + PREREQUISITE_ERROR_PREFIX.length);
    if (payload.includes('|')) {
      const [kind, target, ...detailParts] = payload.split('|');
      if (kind !== 'path_command' && kind !== 'http_service') return undefined;
      return {
        kind,
        target: target ?? '',
        message: detailParts.join('|') || message,
      };
    }
    const parts = payload.split(':');
    const kind = parts[0];
    if (kind !== 'path_command' && kind !== 'http_service') return undefined;
    const target = parts[1] ?? '';
    const detail = parts.slice(2).join(':') || message;
    return { kind, target, message: detail };
  }

  const pathMatch = message.match(/(\S+) CLI not found on PATH/i);
  if (pathMatch) {
    return {
      kind: 'path_command',
      target: pathMatch[1],
      message: message.trim(),
    };
  }

  const daemonMatch = message.match(/daemon not reachable at (\S+)/i);
  if (daemonMatch) {
    const target = daemonMatch[1].replace(/[.,;]+$/, '');
    return {
      kind: 'http_service',
      target,
      message: message.trim(),
    };
  }

  return undefined;
}

// @intent Build human-readable guidance lines from manifest prerequisite metadata
export function formatPrerequisiteGuidance(
  prerequisite: AiProviderPrerequisiteSpec | undefined,
  parsed: ParsedPrerequisiteError,
  options: FormatPrerequisiteGuidanceOptions = {},
): string[] {
  const lines: string[] = [parsed.message];

  if (prerequisite?.docs_url) {
    lines.push(`Documentation: ${prerequisite.docs_url}`);
  }

  if (prerequisite?.setup_instructions?.length) {
    lines.push('');
    lines.push('Setup steps:');
    for (const step of prerequisite.setup_instructions) {
      lines.push(`  • ${step}`);
    }
  }

  const context = options.context ?? 'init';
  if (context === 'doctor') {
    lines.push('');
    lines.push('After fixing, re-run: thonnas doctor ai');
    if (prerequisite?.kind === 'path_command') {
      lines.push(
        'Open a new terminal if the command is still not found (PATH may need to refresh).',
      );
    }
    return lines;
  }

  if (prerequisite && !prerequisite.auto_install) {
    lines.push('');
    lines.push(
      'Automated install is not available for this provider. Install manually, then re-run init.',
    );
  } else if (prerequisite?.auto_install) {
    lines.push('');
    lines.push(
      'When running interactively, init can offer to run the official installer automatically.',
    );
    lines.push(
      'After installing, open a new terminal if the command is still not found (PATH may need to refresh).',
    );
  }

  return lines;
}

// @intent Summarize a prerequisite failure for a confirm prompt
export function summarizePrerequisiteFailure(parsed: ParsedPrerequisiteError): string {
  if (parsed.kind === 'path_command') {
    return `The "${parsed.target}" CLI was not found.`;
  }
  return `The service at ${parsed.target} is not reachable.`;
}

// @intent Show prerequisite guidance interactively or under --ni
export async function showPrerequisiteGuidance(
  manifest: AiProviderManifest,
  parsed: ParsedPrerequisiteError,
  options: PrerequisiteGuidanceOptions = {},
): Promise<void> {
  const log =
    options.log ??
    ((line: string) => {
      if (!options.quiet) Logger.info(line);
    });
  const lines = formatPrerequisiteGuidance(manifest.prerequisite, parsed);

  if (options.ni) {
    log('');
    log('AI provider prerequisite not met:');
    for (const line of lines) log(line);
    if (manifest.prerequisite?.auto_install) {
      log('');
      log('Automated install is skipped under --ni. Install manually, then re-run init.');
    }
    return;
  }

  const summary = summarizePrerequisiteFailure(parsed);
  const confirm = options.confirmShowGuidance;
  if (confirm) {
    const show = await confirm(summary);
    if (!show) {
      if (manifest.prerequisite?.docs_url) {
        log(`See: ${manifest.prerequisite.docs_url}`);
      }
      return;
    }
  }

  log('');
  log('AI provider prerequisite not met:');
  for (const line of lines) log(line);
}

