import { readFile } from 'node:fs/promises';
import path from 'node:path';
import fg from 'fast-glob';
import { getCatalogEventIds, getEventsValidator } from './schema-loader';
import { getRequestProjectRoot } from '../utils/request-context';

export type PublishClaim = string | { id: string; visibility?: 'public' | 'private' };

export interface EventsSubscribeClaim {
  consumerId: string;
  events: string[];
  filter?: { eventType?: string[] };
}

export interface ThonnasEventsFile {
  publishes?: PublishClaim[];
  subscribes?: EventsSubscribeClaim[];
}

export interface CollectedEventsClaim {
  filePath: string;
  data: ThonnasEventsFile;
}

function formatErrors(errors: { instancePath?: string; message?: string }[] | null | undefined): string {
  return (errors ?? [])
    .map((err) => `${err.instancePath || '/'} ${err.message ?? ''}`.trim())
    .join('\n');
}

function relativePathForError(filePath: string): string {
  const base = getRequestProjectRoot() ?? process.cwd();
  return path.relative(base, filePath);
}

export function publishClaimId(claim: PublishClaim): string {
  return typeof claim === 'string' ? claim : claim.id;
}

export function publishClaimIsPrivate(claim: PublishClaim): boolean {
  return typeof claim === 'object' && claim.visibility === 'private';
}

// @intent Domains the shared catalog actually owns (derived from its own ids, e.g. "user",
// "commerce") -- catalog membership is only enforced within these; any other domain prefix
// (e.g. "package", "order") belongs to the declaring module/component itself and needs no
// central registration. Prevents collisions with reserved vendor domains without requiring
// every project-local event to be registered in a shared catalog it doesn't own.
function reservedDomainsFromCatalog(catalog: Set<string>): Set<string> {
  const domains = new Set<string>();
  for (const id of catalog) {
    const domain = id.split('.')[0];
    if (domain) domains.add(domain);
  }
  return domains;
}

function isReservedDomainId(id: string, reservedDomains: Set<string>): boolean {
  const domain = id.split('.')[0];
  return reservedDomains.has(domain);
}

// @intent Validate thonnas-events.json schema plus catalog membership (reserved domains only)
export async function validateEventsFile(filePath: string): Promise<ThonnasEventsFile> {
  const validator = await getEventsValidator();
  const catalog = await getCatalogEventIds();
  const reservedDomains = reservedDomainsFromCatalog(catalog);
  let data: ThonnasEventsFile;
  try {
    data = JSON.parse(await readFile(filePath, 'utf-8')) as ThonnasEventsFile;
  } catch (error) {
    throw new Error(`Failed to parse JSON file at ${filePath}: ${(error as Error).message}`);
  }
  const valid = validator(data);
  if (!valid) {
    const relativePath = relativePathForError(filePath);
    throw new Error(`Events metadata invalid (${relativePath}):\n${formatErrors(validator.errors)}`);
  }
  const publishes = data.publishes ?? [];
  const subscribes = data.subscribes ?? [];
  for (const claim of publishes) {
    const id = publishClaimId(claim);
    if (
      !publishClaimIsPrivate(claim) &&
      !catalog.has(id) &&
      isReservedDomainId(id, reservedDomains)
    ) {
      throw new Error(
        `Events metadata invalid (${relativePathForError(filePath)}): public publish "${id}" is not a catalog id`,
      );
    }
  }
  for (const sub of subscribes) {
    for (const id of sub.events) {
      if (!catalog.has(id) && isReservedDomainId(id, reservedDomains)) {
        throw new Error(
          `Events metadata invalid (${relativePathForError(filePath)}): subscribe "${id}" is not a catalog id`,
        );
      }
    }
  }
  return { publishes, subscribes };
}

// @intent Discover thonnas-events.json claims under a project root
export async function collectEventClaims(rootDir: string): Promise<CollectedEventsClaim[]> {
  const files = await fg('**/thonnas-events.json', {
    cwd: rootDir,
    absolute: true,
    ignore: ['**/node_modules/**', '**/dist/**', '**/.git/**'],
  });
  const claims: CollectedEventsClaim[] = [];
  // @intent Track per-consumer event bindings so a shared consumerId merges across files
  const sharedConsumers = new Map<string, Map<string, { filterKey: string; filePath: string }>>();
  for (const filePath of files) {
    const data = await validateEventsFile(filePath);
    const idsInFile = new Set<string>();
    for (const sub of data.subscribes ?? []) {
      // @intent Refuse the same consumerId declared twice inside one file
      if (idsInFile.has(sub.consumerId)) {
        throw new Error(
          `Duplicate consumerId "${sub.consumerId}" within ${relativePathForError(filePath)}`,
        );
      }
      idsInFile.add(sub.consumerId);
      const bindings = sharedConsumers.get(sub.consumerId) ?? new Map();
      const filterKey = JSON.stringify([...(sub.filter?.eventType ?? [])].sort());
      for (const event of sub.events) {
        const prior = bindings.get(event);
        // @intent Refuse a conflicting binding for one event under a shared consumerId
        if (prior && prior.filePath !== filePath && prior.filterKey !== filterKey) {
          throw new Error(
            `Conflicting binding for event "${event}" of consumerId "${sub.consumerId}" in ${relativePathForError(filePath)} (already ${relativePathForError(prior.filePath)})`,
          );
        }
        if (!prior) bindings.set(event, { filterKey, filePath });
      }
      sharedConsumers.set(sub.consumerId, bindings);
    }
    claims.push({ filePath, data });
  }
  return claims;
}

// @intent Soft-warn when a subscription has no installed publisher (events are not RPC)
export function missingPublisherWarnings(claims: CollectedEventsClaim[]): string[] {
  const published = new Set<string>();
  for (const claim of claims) {
    for (const pub of claim.data.publishes ?? []) {
      published.add(publishClaimId(pub));
    }
  }
  const warnings: string[] = [];
  for (const claim of claims) {
    for (const sub of claim.data.subscribes ?? []) {
      for (const id of sub.events) {
        if (!published.has(id)) {
          warnings.push(
            `subscription ${sub.consumerId} event "${id}" has no installed publisher (warning only)`,
          );
        }
      }
    }
  }
  return warnings;
}

// @intent Validate claims and return missing-publisher warnings without failing resolve
export async function warnMissingEventPublishers(rootDir: string): Promise<string[]> {
  const claims = await collectEventClaims(rootDir);
  return missingPublisherWarnings(claims);
}

