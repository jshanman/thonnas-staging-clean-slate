/**
 * Shared helpers for Thonnas-managed .gitignore entries.
 */
import * as fs from 'fs-extra';
import * as path from 'path';

export const DEFAULT_THONNAS_GITIGNORE_ENTRIES = [
  '.thonnas/packages/',
  '.thonnas/workspace/',
  '.thonnas/cache/',
  '.thonnas/libs/',
  '.thonnas/tmp/',
  '.thonnas/.thonnasrc',
  '**/.thonnas/.lock',
  '**/.thonnas/transactions/',
  '**/.thonnas/backups/',
  '.thonnas/cli-workspaces/',
  // @intent Ignore Cursor/Codex agent scratch dirs in new projects
  '.agents/*',
  '.thonnas/ai-provider-secrets.json',
  '.thonnas/ai-ready.json',
  // @intent Install-state bookkeeping, not the actual installed content. The files it
  // references (.thonnas/libs, .thonnas/packages) are already gitignored above; if this file
  // itself is committed, a fresh clone inherits stale "already installed" records for packages
  // whose real content never made it into git, and `thonnas install` silently skips
  // materializing them.
  '.thonnas/installed-packages.json',
  // @intent Per-user decisions about which config verify scripts may run; must not be shared through git
  '.thonnas/trusted-verify.json',
  // @intent FEAT-010: local deployment ledger, outbox and the beacon secret (a secret: never commit it)
  '.thonnas/deployments/',
  // @intent Written to the repo root by a compose-host EC2's boot script, before the thonnas
  // CLI is even installed (needs THONNAS_INSTALL_SCRIPT_URL/BASE_URL to bootstrap itself) —
  // never meant to be committed.
  '.env.thonnas',
  // @intent `thonnas config resolve` writes real generated secret values (SECRET__* vars) into
  // per-component .env.<env> files, not just structure/templates -- committing one leaks a live
  // credential. .example/.template files are hand-authored placeholders, never generated, so
  // they're carved back out.
  '**/.env.development',
  '**/.env.dev',
  '**/.env.beta',
  '**/.env.staging',
  '**/.env.production',
  // @intent FEAT-018 phase 3: `local` is a keychain-served env too, so its generated .env.local must not be committable either
  '**/.env.local',
  // @intent FEAT-018 phase 4: per-machine marker (no values) that tells infra-docker the env files omit secrets
  'project/generated/config/secrets-injected.*',
  '!**/.env.example',
  '!**/.env.template',
];

export const OPERATIONAL_THONNAS_GITIGNORE_ENTRIES = [
  '.thonnas/libs/',
  '.thonnas/cache/',
  '.thonnas/tmp/',
  '.thonnas/transactions/',
  '.thonnas/backups/',
  '**/.thonnas/.lock',
  '.thonnas/ai-provider-secrets.json',
  '.thonnas/ai-ready.json',
  '.thonnas/installed-packages.json',
  '.thonnas/deployments/',
  '.env.thonnas',
  '**/.env.development',
  '**/.env.dev',
  '**/.env.beta',
  '**/.env.staging',
  '**/.env.production',
  '!**/.env.example',
  '!**/.env.template',
];

const THONNAS_GITIGNORE_HEADING = '# Thonnas CLI';

// @intent Normalize ignore entries so reruns do not duplicate existing paths
function normalizeGitignoreEntry(entry: string): string {
  return entry.trim().replace(/\\/g, '/').replace(/\/+$/, '');
}

// @intent Check whether a .gitignore already contains an equivalent entry
function hasGitignoreEntry(lines: string[], entry: string): boolean {
  const normalizedEntry = normalizeGitignoreEntry(entry);
  return lines.some((line) => normalizeGitignoreEntry(line) === normalizedEntry);
}

// @intent Insert missing Thonnas ignore entries into the existing managed block
function insertIntoThonnasBlock(content: string, missingEntries: string[]): string | undefined {
  const lines = content.split(/\r?\n/);
  const headingIndex = lines.findIndex((line) => line.trim() === THONNAS_GITIGNORE_HEADING);
  if (headingIndex === -1) return undefined;

  let insertIndex = lines.length;
  for (let i = headingIndex + 1; i < lines.length; i += 1) {
    if (lines[i].trim() === '') {
      insertIndex = i;
      break;
    }
  }

  lines.splice(insertIndex, 0, ...missingEntries);
  return lines.join('\n');
}

// @intent Append a Thonnas ignore block without disturbing existing content
function appendThonnasBlock(content: string, missingEntries: string[]): string {
  const separator = content.length === 0 ? '' : content.endsWith('\n') ? '\n' : '\n\n';
  return `${content}${separator}${THONNAS_GITIGNORE_HEADING}\n${missingEntries.join('\n')}\n`;
}

// @intent Ensure required Thonnas paths are ignored idempotently
export async function ensureThonnasGitignoreEntries(
  projectRoot: string,
  entries: string[],
): Promise<boolean> {
  const gitignorePath = path.join(projectRoot, '.gitignore');
  let content = '';

  if (await fs.pathExists(gitignorePath)) {
    content = await fs.readFile(gitignorePath, 'utf-8');
  }

  const lines = content.split(/\r?\n/);
  const missingEntries = entries.filter((entry) => !hasGitignoreEntry(lines, entry));
  if (missingEntries.length === 0) return false;

  const nextContent = insertIntoThonnasBlock(content, missingEntries)
    ?? appendThonnasBlock(content, missingEntries);

  await fs.ensureDir(path.dirname(gitignorePath));
  await fs.writeFile(gitignorePath, nextContent, 'utf-8');
  return true;
}

// @intent Ensure full default Thonnas project scratch paths are ignored
export async function ensureDefaultThonnasGitignored(projectRoot: string): Promise<boolean> {
  return ensureThonnasGitignoreEntries(projectRoot, DEFAULT_THONNAS_GITIGNORE_ENTRIES);
}

// @intent Ensure operational Thonnas scratch paths are ignored outside init
export async function ensureOperationalThonnasGitignored(projectRoot: string): Promise<boolean> {
  return ensureThonnasGitignoreEntries(projectRoot, OPERATIONAL_THONNAS_GITIGNORE_ENTRIES);
}

