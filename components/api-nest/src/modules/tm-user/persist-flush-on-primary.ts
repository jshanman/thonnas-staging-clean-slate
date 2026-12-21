import type { EntityManager, TransactionOptions } from '@mikro-orm/core';

/**
 * MikroORM 5.9 documents FindOptions.connectionType: 'write' for a primary read.
 * @mikro-orm/mongodb 5.9 ignores that flag (find always uses getConnection('read')),
 * and Mongo uses one client — DSN readPreference applies to every find.
 *
 * persistAndFlush then reloads version via find({ _id: $in }) on that read preference.
 * A transaction session with readPreference primary is the Mongo-required way to pin
 * that specific reload to the writer without changing the default DSN.
 *
 * DocumentDB cannot create a collection inside a multi-document transaction. Ensure
 * the entity collection exists before the session so a clean cluster can register.
 */
export const PRIMARY_READ_TX = { readPreference: 'primary' as const };

function collectionNameFor(em: EntityManager, entity: object): string | undefined {
  const name = entity.constructor?.name;
  if (!name || name === 'Object') return undefined;
  try {
    return em.getMetadata().get(name)?.collection;
  } catch {
    return undefined;
  }
}

async function ensureEntityCollection(em: EntityManager, entity: object): Promise<void> {
  const collection = collectionNameFor(em, entity);
  if (!collection) return;
  const db = (
    em.getConnection() as { getDb?: () => { createCollection?: (name: string) => Promise<unknown> } }
  ).getDb?.();
  if (!db?.createCollection) return;
  try {
    await db.createCollection(collection);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!/already exists|NamespaceExists|NamespaceExistsException/i.test(msg)) {
      throw err;
    }
  }
}

export async function persistFlushOnPrimary(em: EntityManager, entity: object): Promise<void> {
  await ensureEntityCollection(em, entity);
  await em.transactional(async (tem) => {
    tem.persist(entity);
  }, PRIMARY_READ_TX as TransactionOptions);
}

