import { COMMERCE_EVENT_TYPES } from '@thonnas/contracts';
import type { AttributeValue, CommerceEntitlementGrantedPayload, CommerceEntitlementRevokedPayload, DomainEventEnvelope, ThonnasEventConsumer, UserAttributesPort } from '@thonnas/contracts';
import { KeyedLock } from './keyed-lock';

// @usecase Entitlements@1.0.0
// @intent The entitlement-to-user-attributes projection (R-7), in the core: `commerce.entitlement.granted|revoked` events become keys of the `commerce`
// attribute namespace through the `UserAttributesPort`. The old consumer (tm-user `entitlements.consumer.ts`) read the whole `commerce` bag, merged and wrote it
// back, so two grants of one user could lose an update (the port's `patch` is last-write-wins per key). Here every source owns its OWN keys:
//
//   grant-<id>-permissions  string[]   grant-<id>-sku  string   grant-<id>-subscription  string (when the grant has one)
//   revoked-<id>            true       a revoked source stays revoked, so a redelivered grant cannot resurrect it
//   permissionIds           string[]   the union of the grants, written for readers that want one key; DERIVED, healed on every event
//   (`registeredFirstName` is no longer written: Phase 13 Q-2 A, nothing reads it and the provider cannot erase it after a delete)
//
// `<id>` is the source id ENCODED (`encodeSourceId`: base64url of its UTF-8 bytes): the real attribute store allows only `[A-Za-z0-9_-]+` in a name, because a name becomes part of
// a dotted MongoDB path, and a source id is `<orderId>:<SKU>` (a colon, maybe dots). The contract's in-memory double accepts any key, which hid this until the Phase 13 plan review.
//
// Two grants of different sources touch different keys, so neither can overwrite the other; the one shared key (`permissionIds`) is recomputed from the keys after
// every write and serialized per user inside a process. `readPermissionIds` derives the union from the per-source keys and never trusts the stored aggregate.

export const COMMERCE_NAMESPACE = 'commerce';
const LEGACY_SOURCE = 'legacy';
const GRANT = 'grant-';
const REVOKED = 'revoked-';

/** A source id as a name part: base64url of its UTF-8 bytes, so any id becomes `[A-Za-z0-9_-]+` and two different ids never share a name. */
export const encodeSourceId = (id: string): string => Buffer.from(id, 'utf8').toString('base64url');
/** The source id of an encoded name part (the migration and the readers use it). */
export const decodeSourceId = (encoded: string): string => Buffer.from(encoded, 'base64url').toString('utf8');

export const grantKey = (id: string, field: 'permissions' | 'sku' | 'subscription') => `${GRANT}${encodeSourceId(id)}-${field}`;
export const revokedKey = (id: string) => `${REVOKED}${encodeSourceId(id)}`;

const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

/** The union of the permission ids of every non-revoked grant in a `commerce` namespace, sorted. Pure. */
export function permissionIdsOf(namespace: Record<string, AttributeValue>): string[] {
  const ids = new Set<string>();
  for (const [key, value] of Object.entries(namespace)) {
    const match = /^grant-([A-Za-z0-9_-]+)-permissions$/.exec(key); // greedy: the last `-permissions` is the field, the middle is the encoded id
    if (!match || namespace[`${REVOKED}${match[1]}`] === true || !isStringArray(value)) continue;
    for (const id of value) ids.add(id);
  }
  return [...ids].sort((a, b) => a.localeCompare(b));
}

/** The user's permission ids, read from the per-source keys. */
export async function readPermissionIds(attributes: UserAttributesPort, userId: string): Promise<string[]> {
  return permissionIdsOf(await attributes.getNamespace(userId, COMMERCE_NAMESPACE));
}

// @intent A user the old consumer wrote has a stored `permissionIds` and no per-source keys. Their permissions must survive the cut-over: before the first
// event of such a user is applied, the stored ids become one synthetic source `legacy` (so the union keeps them). Limit: the old per-source ids
// (`grantSources`) are not known to the port, so a legacy permission can only be removed by migrating the old bag into per-source keys (Phase 13).
export function legacySeed(ns: Record<string, AttributeValue>): Record<string, AttributeValue> | null {
  const stored = ns.permissionIds;
  const hasSources = Object.keys(ns).some((k) => k.startsWith(GRANT) || k.startsWith(REVOKED));
  if (hasSources || !isStringArray(stored) || stored.length === 0) return null;
  return { [grantKey(LEGACY_SOURCE, 'permissions')]: [...stored], [grantKey(LEGACY_SOURCE, 'sku')]: LEGACY_SOURCE };
}

const defaultLock = new KeyedLock();

/** The real provider refuses a write to a soft-deleted or unknown user with `user_not_found` (it also reads such a user as empty); the legacy consumer wrote nothing for it (D15). */
const isUserNotFound = (err: unknown): boolean => typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'user_not_found'

export interface EntitlementProjectionInput {
  consumer: ThonnasEventConsumer;
  attributes: UserAttributesPort;
  /**
   * Cut-over switch (Phases 12 and 13): while tm-user's own `entitlements.consumer.ts` is registered both would write the `commerce` namespace, so the project
   * passes `false` until it removes that consumer. Registering nothing is the safe default of a project that has not decided.
   */
  active: boolean;
  lock?: KeyedLock;
}

/** Register the two handlers when `active`; returns how many it registered (0 or 2). */
export function registerEntitlementProjection(input: EntitlementProjectionInput): number {
  if (!input.active) return 0;
  const { consumer, attributes } = input;
  const lock = input.lock ?? defaultLock;

  // the stored aggregate is recomputed from the per-source keys and checked again after the write (a few rounds): a write of another process that landed in
  // between is folded in. Between processes it stays eventually consistent; `readPermissionIds` is the exact reader.
  const heal = async (userId: string): Promise<void> => {
    for (let round = 0; round < 3; round += 1) {
      const ns = await attributes.getNamespace(userId, COMMERCE_NAMESPACE);
      const union = permissionIdsOf(ns);
      const stored = ns.permissionIds;
      if (isStringArray(stored) && stored.length === union.length && stored.every((id, i) => id === union[i])) return;
      await attributes.patch(userId, COMMERCE_NAMESPACE, { permissionIds: union });
    }
  };
  const adoptLegacy = async (userId: string): Promise<Record<string, AttributeValue>> => {
    const ns = await attributes.getNamespace(userId, COMMERCE_NAMESPACE);
    const seed = legacySeed(ns);
    if (!seed) return ns;
    await attributes.patch(userId, COMMERCE_NAMESPACE, seed);
    return { ...ns, ...seed };
  };

  // one user's events run one after the other; a deleted or unknown user is a no-op that does not retry (D15), any other failure rejects so the event is redelivered
  const forUser = (userId: string, task: () => Promise<void>): Promise<void> =>
    lock.run(userId, async () => {
      try {
        await task();
      } catch (err) {
        if (isUserNotFound(err)) return;
        throw err;
      }
    });

  consumer.register<CommerceEntitlementGrantedPayload>(COMMERCE_EVENT_TYPES.entitlementGranted, async (envelope: DomainEventEnvelope<CommerceEntitlementGrantedPayload>) => {
    const { userId, permissionIds, sku, sourcePurchaseId, sourceSubscriptionId } = envelope.payload;
    await forUser(userId, async () => {
      const ns = await adoptLegacy(userId);
      if (ns[revokedKey(sourcePurchaseId)] !== true) {
        const keys: Record<string, AttributeValue> = { [grantKey(sourcePurchaseId, 'permissions')]: [...permissionIds], [grantKey(sourcePurchaseId, 'sku')]: sku };
        if (sourceSubscriptionId) keys[grantKey(sourcePurchaseId, 'subscription')] = sourceSubscriptionId;
        await attributes.patch(userId, COMMERCE_NAMESPACE, keys);
      }
      await heal(userId);
    });
  });

  consumer.register<CommerceEntitlementRevokedPayload>(COMMERCE_EVENT_TYPES.entitlementRevoked, async (envelope: DomainEventEnvelope<CommerceEntitlementRevokedPayload>) => {
    const { userId, sourcePurchaseId } = envelope.payload;
    await forUser(userId, async () => {
      await adoptLegacy(userId);
      // the revoked mark goes first: if the process stops after it, a redelivered grant is already refused and the redelivered revoke finishes the cleanup
      await attributes.patch(userId, COMMERCE_NAMESPACE, { [revokedKey(sourcePurchaseId)]: true });
      for (const field of ['permissions', 'sku', 'subscription'] as const) await attributes.deleteKey(userId, COMMERCE_NAMESPACE, grantKey(sourcePurchaseId, field));
      await heal(userId);
    });
  });
  return 2;
}

