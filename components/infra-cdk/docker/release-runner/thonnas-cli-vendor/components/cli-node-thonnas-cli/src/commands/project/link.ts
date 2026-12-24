/**
 * `thonnas project` — this checkout's marketplace project.
 *
 * The marketplace keys a project by its name (the root `thonnas-package.json` `name`) within the signed-in account,
 * so there is nothing to link by hand and no id in the manifest: installs and deploys find the project themselves.
 *
 *   thonnas project link            -> find (or register, the first time) this project and show it
 *   thonnas project rename <name>   -> rename it on the marketplace and in thonnas-package.json together
 *
 * Renaming only the manifest would make the checkout resolve to a new, empty project, so `rename` changes both.
 * If you are not logged in or the marketplace is unreachable either command fails with a clear message and writes
 * nothing (AC-35.5).
 *
 * @usecase Project@1.0.0
 * @action link
 */

import { Command } from 'commander';
import { AuthTokenResolver } from '../../lib/auth-token-resolver';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { resolveRegistryUrlForPublish } from '../../lib/package-source-config';
import {
  ProjectLink,
  ProjectLinkError,
  ProjectLinkResult,
  ProjectLinkStore,
  requestProjectLink,
  requestProjectRename,
} from '../../lib/project-link';

export interface ProjectLinkOptions {
  /** Global --dry-run: say what would happen, call nothing, write nothing. */
  dryRun?: boolean;
}

export interface ProjectRenameOptions {
  /** The new project name. */
  name: string;
  dryRun?: boolean;
}

// @intent Everything the commands touch is injectable so tests need no network, disk or TTY
export interface ProjectLinkDeps {
  getToken: () => Promise<string | null>;
  getRegistryUrl: () => Promise<string>;
  request: typeof requestProjectLink;
  rename: typeof requestProjectRename;
  store: Pick<typeof ProjectLinkStore, 'write' | 'getRoot' | 'projectName' | 'manifestName' | 'writeManifestName' | 'hasLegacyManifestBlock'>;
  out: Pick<typeof OutputFormatter, 'success' | 'info' | 'warning'>;
}

export interface ProjectLinkOutcome {
  /** The resolved project; null for a dry run, which asks nothing. */
  link: ProjectLink | null;
  /** true when the marketplace created the project just now. */
  created: boolean;
  dryRun?: boolean;
}

// @intent Login-style resolution (env, .env, preferences, default) so CLI_NODE_THONNAS_CLI_REGISTRY_URL can steer it
async function defaultRegistryUrl(): Promise<string> {
  return resolveRegistryUrlForPublish({});
}

export function defaultProjectLinkDeps(): ProjectLinkDeps {
  return {
    // THONNAS_REGISTRY_AUTH_TOKEN (CI) first, then the token stored by `thonnas login`
    getToken: () => AuthTokenResolver.resolveToken(),
    getRegistryUrl: defaultRegistryUrl,
    request: requestProjectLink,
    rename: requestProjectRename,
    store: ProjectLinkStore,
    out: OutputFormatter,
  };
}

async function requireToken(deps: ProjectLinkDeps, nothing: string): Promise<string> {
  const token = await deps.getToken();
  if (!token) throw new ProjectLinkError('not_authenticated', `You are not logged in to the marketplace. Run \`thonnas login\`, then try again. ${nothing}`);
  return token;
}

const LEGACY_BLOCK_NOTE =
  'thonnas-package.json still has a "thonnas.marketplace_project" block from an older CLI. It is no longer used: the project is found by its name. You can delete the block.';

// @intent Ask the marketplace for the account's project of this checkout's name (created the first time) and cache the answer
export async function runProjectLink(options: ProjectLinkOptions = {}, deps: ProjectLinkDeps = defaultProjectLinkDeps()): Promise<ProjectLinkOutcome> {
  // Auth first: without it nothing can be asked (AC-35.5).
  const token = await requireToken(deps, 'Nothing was registered.');
  const root = deps.store.getRoot();
  const registryUrl = await deps.getRegistryUrl();
  const name = deps.store.projectName(root);

  if (options.dryRun) {
    deps.out.info(`[dry run] Would look up "${name}" in your account at ${registryUrl}, registering it if you have no project of that name. Nothing was sent or written.`);
    return { link: null, created: false, dryRun: true };
  }

  const result: ProjectLinkResult = await deps.request({ registryUrl, token, name });
  const link: ProjectLink = { projectId: result.project.id, projectName: result.project.name, forName: name };
  await deps.store.write(link, root, registryUrl).catch((error: unknown) => Logger.debug(`Could not cache the marketplace project: ${(error as Error).message}`));

  deps.out.success(
    result.created
      ? `Registered "${link.projectName}" in your marketplace account (${link.projectId}).`
      : `This project is "${link.projectName}" in your marketplace account (${link.projectId}).`,
  );
  if (deps.store.hasLegacyManifestBlock(root)) deps.out.info(LEGACY_BLOCK_NOTE);
  return { link, created: result.created };
}

// @intent Rename on the marketplace first and in the manifest only after it accepted, so a refusal leaves both names as they were
export async function runProjectRename(options: ProjectRenameOptions, deps: ProjectLinkDeps = defaultProjectLinkDeps()): Promise<ProjectLinkOutcome> {
  const newName = options.name?.trim();
  if (!newName) throw new ProjectLinkError('invalid_request', 'The project name cannot be empty.');

  const token = await requireToken(deps, 'Nothing was renamed.');
  const root = deps.store.getRoot();
  const registryUrl = await deps.getRegistryUrl();
  const oldName = deps.store.manifestName(root);
  if (!oldName) throw new ProjectLinkError('invalid_request', 'thonnas-package.json has no "name" to rename. Give the project a name there first; nothing was renamed.');

  if (options.dryRun) {
    deps.out.info(`[dry run] Would rename "${oldName}" to "${newName}" in your account at ${registryUrl} and in thonnas-package.json. Nothing was sent or written.`);
    return { link: null, created: false, dryRun: true };
  }

  // the current project is the one the old name resolves to (registered now if the account never had it)
  const current = await deps.request({ registryUrl, token, name: oldName });
  const renamed = current.project.name === newName ? current.project : await deps.rename({ registryUrl, token, projectId: current.project.id, name: newName });
  await deps.store.writeManifestName(newName, root);
  const link: ProjectLink = { projectId: renamed.id, projectName: renamed.name, forName: newName };
  await deps.store.write(link, root, registryUrl).catch((error: unknown) => Logger.debug(`Could not cache the marketplace project: ${(error as Error).message}`));

  deps.out.success(`Renamed "${oldName}" to "${renamed.name}" on the marketplace and in thonnas-package.json (${renamed.id}). Commit thonnas-package.json so every checkout uses the new name.`);
  return { link, created: false };
}

function fail(what: string, error: unknown): never {
  if (error instanceof ProjectLinkError) {
    Logger.debug(`${what} failed: ${error.kind}${error.apiCode ? ` (${error.apiCode})` : ''}`);
    OutputFormatter.error(error.message);
  } else {
    OutputFormatter.error(`${what} failed`, error as Error);
  }
  process.exit(1);
}

const HELP = `
Global options that apply: --dry-run.
Registry: env CLI_NODE_THONNAS_CLI_REGISTRY_URL, then project preferences. Auth: env THONNAS_REGISTRY_AUTH_TOKEN
(CI), otherwise the token stored by \`thonnas login\`.`;

// @intent Register `thonnas project link` and `thonnas project rename`
export function registerProjectCommand(parent: Command): void {
  const project = parent.command('project').description("This checkout's marketplace project (found by the name in thonnas-package.json)");

  project
    .command('link')
    .description('Show the marketplace project of this checkout, registering it in your account the first time')
    .addHelpText('after', HELP)
    // `--dry-run` is the program's global option; read it with optsWithGlobals() -- redefining it here would never receive the value.
    .action(async (_opts: unknown, command: Command) => {
      const opts = command.optsWithGlobals<{ dryRun?: boolean }>();
      try {
        await runProjectLink({ dryRun: opts.dryRun });
      } catch (error: unknown) {
        fail('Project link', error);
      }
    });

  project
    .command('rename <name>')
    .description('Rename this project on the marketplace and in thonnas-package.json together')
    .addHelpText('after', HELP)
    .action(async (name: string, _opts: unknown, command: Command) => {
      const opts = command.optsWithGlobals<{ dryRun?: boolean }>();
      try {
        await runProjectRename({ name, dryRun: opts.dryRun });
      } catch (error: unknown) {
        fail('Project rename', error);
      }
    });
}

