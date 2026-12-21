export const USER_ROLE_NAMESPACE = 'user';

export type RoleBag = Record<string, Record<string, Record<string, unknown>>>;

function isRoleBag(value: unknown): value is RoleBag {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function unwrapRoleBag(roles: unknown): RoleBag | string[] | undefined {
  if (Array.isArray(roles) && roles.length === 1 && isRoleBag(roles[0])) {
    return roles[0];
  }
  if (Array.isArray(roles) || isRoleBag(roles)) {
    return roles;
  }
  return undefined;
}

/** @intent JWT roles are the inner keys of the roles bag, not a second stored list. */
export function jwtRolesFromNamespaced(
  roles?: RoleBag | string[] | null,
  legacyRoles?: string[],
): string[] {
  const bag = unwrapRoleBag(roles);
  if (Array.isArray(bag)) {
    return [...bag];
  }
  const keys: string[] = [];
  const seen = new Set<string>();
  if (isRoleBag(bag)) {
    for (const group of Object.values(bag)) {
      if (!group || typeof group !== 'object') continue;
      for (const key of Object.keys(group)) {
        if (!key || seen.has(key)) continue;
        seen.add(key);
        keys.push(key);
      }
    }
  }
  if (keys.length === 0 && legacyRoles?.length) {
    return [...legacyRoles];
  }
  return keys;
}

export function defaultIdentityRoles(): RoleBag {
  return { [USER_ROLE_NAMESPACE]: { user: {} } };
}

/** @intent Admin string[] updates write the identity namespace and leave other namespaces intact. */
export function replaceIdentityRoleKeys(
  roles: RoleBag | undefined,
  roleKeys: string[],
): RoleBag {
  const current = unwrapRoleBag(roles);
  const next: RoleBag = { ...(isRoleBag(current) ? current : {}) };
  const previous = next[USER_ROLE_NAMESPACE] ?? {};
  const userNs: Record<string, Record<string, unknown>> = {};
  for (const key of roleKeys) {
    if (!key) continue;
    userNs[key] = previous[key] ?? {};
  }
  next[USER_ROLE_NAMESPACE] = userNs;
  return next;
}

type CollectionLike = {
  updateMany: (
    filter: Record<string, unknown>,
    update: unknown,
  ) => Promise<unknown>;
};

/** @intent Rename namespacedAttributes/namespacedRoles and convert leftover string[] roles. */
export async function renameLegacyUserBagFields(collection: CollectionLike): Promise<void> {
  await collection.updateMany(
    { namespacedAttributes: { $exists: true }, attributes: { $exists: false } },
    [{ $set: { attributes: '$namespacedAttributes' } }],
  );
  await collection.updateMany(
    {
      namespacedRoles: { $exists: true },
      $or: [{ roles: { $type: 'array' } }, { roles: { $exists: false } }],
    },
    [{ $set: { roles: '$namespacedRoles' } }],
  );
  await collection.updateMany(
    { roles: { $type: 'array', $elemMatch: { user: { $exists: true } } } },
    [{ $set: { roles: { $arrayElemAt: ['$roles', 0] } } }],
  );
  await collection.updateMany(
    { roles: { $type: 'array' } },
    [
      {
        $set: {
          roles: {
            user: {
              $arrayToObject: {
                $map: {
                  input: '$roles',
                  as: 'role',
                  in: { k: '$$role', v: {} },
                },
              },
            },
          },
        },
      },
    ],
  );
  await collection.updateMany(
    {
      $or: [
        { namespacedAttributes: { $exists: true } },
        { namespacedRoles: { $exists: true } },
      ],
    },
    { $unset: { namespacedAttributes: '', namespacedRoles: '' } },
  );
}

