/**
 * Host AI Provider — rules context assembly
 *
 * Resolves the project's already-generated AI rules into an `AiRulesContext` in the
 * shape the provider lib expects, per its declared `rules_format`. Native formats
 * (cursor / agentsmd / claudemd) expose on-disk paths the lib reads with
 * `cwd = projectRoot`; `prompt-prefix` providers (e.g. local LLMs) instead receive
 * aggregated `rulesText` the CLI prepends to the prompt.
 *
 * Explicit `projectRoot` (no `process.cwd()`, Phase 2 learning L-7).
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import type { AiRulesContext } from './contract';
import type { AiRulesFormat } from './manifest-types';

// @intent Collect existing on-disk rules artifacts for a format
async function existingPaths(projectRoot: string, candidates: string[]): Promise<string[]> {
  const found: string[] = [];
  for (const rel of candidates) {
    const abs = path.join(projectRoot, rel);
    if (await fs.pathExists(abs)) found.push(abs);
  }
  return found;
}

// @intent Read the first existing file from candidates into text
async function firstFileText(projectRoot: string, candidates: string[]): Promise<{ text: string; usedPath?: string }> {
  for (const rel of candidates) {
    const abs = path.join(projectRoot, rel);
    if (await fs.pathExists(abs)) {
      try {
        return { text: await fs.readFile(abs, 'utf-8'), usedPath: abs };
      } catch {
        // try next candidate
      }
    }
  }
  return { text: '' };
}

// @intent Assemble AiRulesContext for the provider's preferred rules_format
export async function assembleRulesContext(
  projectRoot: string,
  rulesFormat: AiRulesFormat,
): Promise<AiRulesContext> {
  switch (rulesFormat) {
    case 'cursor': {
      const rulesPaths = await existingPaths(projectRoot, [
        path.join('.cursor', 'rules'),
        '.cursorrules',
      ]);
      return { projectRoot, rulesFormat, rulesPaths };
    }
    case 'agentsmd': {
      const rulesPaths = await existingPaths(projectRoot, ['AGENTS.md']);
      return { projectRoot, rulesFormat, rulesPaths };
    }
    case 'claudemd': {
      const rulesPaths = await existingPaths(projectRoot, ['CLAUDE.md', 'AGENTS.md']);
      return { projectRoot, rulesFormat, rulesPaths };
    }
    case 'prompt-prefix': {
      const { text, usedPath } = await firstFileText(projectRoot, ['AGENTS.md', '.cursorrules']);
      return {
        projectRoot,
        rulesFormat,
        rulesPaths: usedPath ? [usedPath] : [],
        rulesText: text,
      };
    }
    default: {
      // Exhaustive guard: unknown formats degrade to no rules.
      return { projectRoot, rulesFormat, rulesPaths: [] };
    }
  }
}

