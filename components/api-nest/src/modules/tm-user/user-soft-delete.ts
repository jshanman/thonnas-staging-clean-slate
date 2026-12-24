import { randomBytes } from 'crypto';

/**
 * Soft delete of a user (strategy `identity.user.lifecycle`). The rules D1 to D15 are in `docs/user-soft-delete.md`.
 * This file holds the pure parts: the personal-key list, the tombstone address and the update pipeline.
 */

/** Domain of the tombstone address. `.invalid` is reserved (RFC 2606), so no real mailbox can ever match it. */
export const TOMBSTONE_EMAIL_DOMAIN = 'deleted.invalid';

/**
 * Attribute keys that hold personal values; the delete removes exactly these from the kept `attributes` bag (D5).
 * Every other key and namespace stays (D6). One entry per key; the spec has one case per entry.
 */
export type PersonalAttributeKey = { namespace: string; key: string };

/**
 * tm-user is agnostic: it knows no project namespace, so the default list is empty. A project that stores a personal value in
 * an attribute lists it by overriding `UsersService.personalAttributeKeys()`; the spec drives the rule with a synthetic key.
 */
export const PERSONAL_ATTRIBUTE_KEYS: ReadonlyArray<PersonalAttributeKey> = [];

const pathsOf = (keys: ReadonlyArray<PersonalAttributeKey>): string[] => keys.map(({ namespace, key }) => `${namespace}.${key}`);

/** The tombstone address of a user id (D1): unique per user, never a deliverable address. */
export const tombstoneEmail = (userId: string): string => `deleted-${userId}@${TOMBSTONE_EMAIL_DOMAIN}`;

/** True when an address is in the tombstone domain (registration refuses these). */
export const isTombstoneEmail = (email: string): boolean =>
  email.trim().toLowerCase().endsWith(`@${TOMBSTONE_EMAIL_DOMAIN}`);

/** Random, unusable credential values (D3): no password matches them, so the account cannot sign in. */
export function unusableCredentials(): { passwordHash: string; salt: string } {
  return { passwordHash: randomBytes(48).toString('hex'), salt: randomBytes(16).toString('hex') };
}

/**
 * The attributes bag without its personal keys (D5, D6). A missing or null bag stays as it is; a namespace that is not
 * an object stays as it is. Only `$type`-guarded operators are used so it works on any stored shape.
 */
function scrubbedAttributes(personalKeys: ReadonlyArray<PersonalAttributeKey>): Record<string, unknown> {
  const isObject = (expr: string) => ({ $eq: [{ $type: expr }, 'object'] });
  return {
    $cond: [
      isObject('$attributes'),
      {
        $arrayToObject: {
          $map: {
            input: { $objectToArray: '$attributes' },
            as: 'ns',
            in: {
              k: '$$ns.k',
              v: {
                $cond: [
                  isObject('$$ns.v'),
                  {
                    $arrayToObject: {
                      $filter: {
                        input: { $objectToArray: '$$ns.v' },
                        as: 'entry',
                        cond: {
                          $not: [
                            { $in: [{ $concat: ['$$ns.k', '.', '$$entry.k'] }, { $literal: pathsOf(personalKeys) }] },
                          ],
                        },
                      },
                    },
                  },
                  '$$ns.v',
                ],
              },
            },
          },
        },
      },
      '$attributes',
    ],
  };
}

/**
 * The one update that deletes a user (D1 to D9). `$replaceWith` is an ALLOWLIST: only the fields written here survive, so
 * a field added to the document later, or a legacy one, is removed too. `version` is bumped so a managed copy loaded
 * before the delete cannot flush over the tombstone.
 */
export function softDeletePipeline(input: {
  now: Date;
  passwordHash: string;
  salt: string;
  personalKeys?: ReadonlyArray<PersonalAttributeKey>;
}): unknown[] {
  const { now, passwordHash, salt, personalKeys = PERSONAL_ATTRIBUTE_KEYS } = input;
  return [
    {
      $replaceWith: {
        _id: '$_id',
        email: { $concat: ['deleted-', { $toString: '$_id' }, `@${TOMBSTONE_EMAIL_DOMAIN}`] },
        passwordHash: { $literal: passwordHash },
        salt: { $literal: salt },
        isEmailVerified: false,
        createdAt: '$createdAt',
        updatedAt: { $literal: now },
        version: { $add: [{ $ifNull: ['$version', 0] }, 1] },
        deletedAt: { $literal: now },
        roles: { $literal: {} },
        attributes: scrubbedAttributes(personalKeys),
      },
    },
  ];
}

