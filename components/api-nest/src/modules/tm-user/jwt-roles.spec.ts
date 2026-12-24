import {
  defaultIdentityRoles,
  jwtRolesFromNamespaced,
  renameLegacyUserBagFields,
  replaceIdentityRoleKeys,
} from './jwt-roles';

describe('jwtRolesFromNamespaced', () => {
  it('extracts inner role keys across namespaces', () => {
    expect(
      jwtRolesFromNamespaced({
        user: { user: {}, admin: {} },
        sample: { subscriber: {} },
      }),
    ).toEqual(['user', 'admin', 'subscriber']);
  });

  it('unwraps a one-element array left by the field rename', () => {
    expect(
      jwtRolesFromNamespaced([{ user: { user: {} }, sample: { subscriber: {} } }] as never),
    ).toEqual(['user', 'subscriber']);
  });

  it('treats a leftover string[] as JWT roles', () => {
    expect(jwtRolesFromNamespaced(['user', 'admin'])).toEqual(['user', 'admin']);
  });

  it('falls back to the legacy roles array when the bag is empty', () => {
    expect(jwtRolesFromNamespaced(undefined, ['user'])).toEqual(['user']);
    expect(jwtRolesFromNamespaced({}, ['admin'])).toEqual(['admin']);
  });

  it('ignores the legacy array when the bag has keys', () => {
    expect(
      jwtRolesFromNamespaced({ sample: { subscriber: {} } }, ['user']),
    ).toEqual(['subscriber']);
  });
});

describe('replaceIdentityRoleKeys', () => {
  it('writes identity keys and keeps other namespaces', () => {
    const next = replaceIdentityRoleKeys(
      { user: { user: {} }, sample: { subscriber: {} } },
      ['admin'],
    );
    expect(next).toEqual({
      user: { admin: {} },
      sample: { subscriber: {} },
    });
    expect(jwtRolesFromNamespaced(next)).toEqual(['admin', 'subscriber']);
  });

  it('seeds the default registered identity role', () => {
    expect(defaultIdentityRoles()).toEqual({ user: { user: {} } });
    expect(jwtRolesFromNamespaced(defaultIdentityRoles())).toEqual(['user']);
  });
});

describe('renameLegacyUserBagFields', () => {
  it('copies prefixed fields and converts a leftover roles array', async () => {
    const calls: Array<{ filter: Record<string, unknown>; update: unknown }> = [];
    await renameLegacyUserBagFields({
      async updateMany(filter, update) {
        calls.push({ filter, update });
      },
    });
    expect(calls).toHaveLength(5);
    expect(calls[0].filter).toEqual({
      namespacedAttributes: { $exists: true },
      attributes: { $exists: false },
    });
    expect(calls[4].update).toEqual({
      $unset: { namespacedAttributes: '', namespacedRoles: '' },
    });
  });
});

