import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth/auth.service';
import { UsersController } from './users.controller';
import { assertNotCredentialManaged, CredentialManagedError, isCredentialManaged } from './credential-managed';
import { World } from './user-soft-delete.test-support';

/**
 * Managed credential and token invalidation (FEAT-008 US-12, AC-12.3 to AC-12.5, AC-12.7).
 * Built on the same in-process world as the soft delete spec: the real UsersService and AuthService over stub collections.
 */

const CONFIG: Record<string, unknown> = {
  'tm-user.jwt.secret': 'access-secret',
  'tm-user.jwt.refreshSecret': 'refresh-secret',
  'tm-user.jwt.expiresIn': '15m',
  'tm-user.jwt.refreshExpiresIn': '7d',
  'tm-user.passwordReset.tokenExpirationMinutes': 60,
  'tm-user.passwordReset.webHost': 'http://localhost:4200',
  'tm-user.passwordReset.urlPath': '/auth/reset-password',
};

const UNKNOWN_EMAIL = 'nobody@example.com';
const MANAGED_EMAIL = 'managed@example.com';
const NORMAL_EMAIL = 'normal@example.com';

function build() {
  const world = new World();
  const managedId = world.seedOther({ email: MANAGED_EMAIL, credentialManaged: true, credentialManagedBy: 'secret-manager' });
  const normalId = world.seedOther({ email: NORMAL_EMAIL });
  const jwt = new JwtService({ secret: 'access-secret' });
  const rows: Array<Record<string, any>> = [];
  const resetRepo = {
    findOne: async (c: { token: string }) => rows.find((r) => r.token === c.token) ?? null,
    find: async () => [] as unknown[],
    create: jest.fn((d: Record<string, any>) => {
      rows.push(d);
      return d;
    }),
    persistAndFlush: jest.fn(async () => undefined),
  };
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  const throttle = {
    keysFor: () => ({ account: 'acct:0123456789abcdef' }),
    assertAllowed: async () => undefined,
    recordFailure: async () => undefined,
    clearAccount: async () => undefined,
  };
  const auth = new AuthService(
    world.svc,
    jwt,
    { get: (k: string, d?: unknown) => (k in CONFIG ? CONFIG[k] : d) } as never,
    world.authEmail as never,
    world.verification(),
    resetRepo as never,
    logger as never,
    throttle as never,
  );
  const addToken = (userId: string, token = 't'.repeat(64)) => {
    rows.push({ token, userId, isUsed: false, expiresAt: new Date(Date.now() + 3_600_000) });
    return token;
  };
  return { world, auth, jwt, managedId, normalId, resetRepo, logger, addToken, rows };
}

describe('credential-managed helper', () => {
  it('is true only for an explicit true', () => {
    expect(isCredentialManaged({ credentialManaged: true })).toBe(true);
    expect(isCredentialManaged({ credentialManaged: false })).toBe(false);
    expect(isCredentialManaged({})).toBe(false);
    expect(isCredentialManaged(null)).toBe(false);
    expect(isCredentialManaged(undefined)).toBe(false);
    expect(isCredentialManaged({ credentialManaged: 'true' as never })).toBe(false);
  });

  it('assertNotCredentialManaged throws a 403 only for a managed account', () => {
    expect(() => assertNotCredentialManaged({ credentialManaged: true }, 'delete')).toThrow(CredentialManagedError);
    expect(() => assertNotCredentialManaged({ credentialManaged: true })).toThrow(ForbiddenException);
    expect(() => assertNotCredentialManaged({})).not.toThrow();
  });
});

describe('forgot-password', () => {
  it('managed user: no token written, no email sent, same result as an unknown email', async () => {
    const { auth, resetRepo, world } = build();
    const unknown = await auth.forgotPassword({ email: UNKNOWN_EMAIL } as never);
    const unknownCalls = { created: resetRepo.create.mock.calls.length, mails: world.authEmail.sendPasswordResetEmail.mock.calls.length };
    const managed = await auth.forgotPassword({ email: MANAGED_EMAIL } as never);
    expect(managed).toEqual(unknown);
    expect(managed).toBeUndefined();
    expect(resetRepo.create).toHaveBeenCalledTimes(unknownCalls.created);
    expect(resetRepo.persistAndFlush).not.toHaveBeenCalled();
    expect(world.authEmail.sendPasswordResetEmail).toHaveBeenCalledTimes(unknownCalls.mails);
    expect(world.authEmail.sendPasswordResetEmail).not.toHaveBeenCalled();
  });

  it('normal user: a token is written and the mail is sent, as before', async () => {
    const { auth, resetRepo, world } = build();
    await auth.forgotPassword({ email: NORMAL_EMAIL } as never);
    expect(resetRepo.create).toHaveBeenCalledTimes(1);
    expect(world.authEmail.sendPasswordResetEmail).toHaveBeenCalledTimes(1);
  });
});

describe('reset-password', () => {
  const dto = (token: string) => ({ token, password: 'NewPassword123!', confirmPassword: 'NewPassword123!' }) as never;

  it('refuses a valid token of a managed user with the same answer as an invalid token', async () => {
    const { auth, managedId, addToken, world, logger } = build();
    const before = JSON.stringify(world.stub.docs.get(managedId));
    const token = addToken(managedId);
    const managed = await auth.resetPassword(dto(token)).catch((e) => e);
    const unknown = await auth.resetPassword(dto('x'.repeat(64))).catch((e) => e);
    expect(managed).toBeInstanceOf(BadRequestException);
    expect(managed.message).toBe('Invalid or expired token');
    expect(managed.message).toBe(unknown.message);
    expect(JSON.stringify(world.stub.docs.get(managedId))).toBe(before);
    expect(world.authEmail.sendPasswordChangeConfirmation).not.toHaveBeenCalled();
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain(token);
  });

  it('normal user: the reset works and sets tokensValidAfter', async () => {
    const { auth, normalId, addToken, world } = build();
    const result = await auth.resetPassword(dto(addToken(normalId)));
    expect(result.accessToken).toBeTruthy();
    expect(new Date(world.stub.docs.get(normalId)?.tokensValidAfter as Date).getTime()).toBeGreaterThan(0);
  });
});

describe('change-password', () => {
  const dto = { currentPassword: 'Current123!', newPassword: 'NewPassword123!' } as never;

  it('refuses a managed user even with the correct current password', async () => {
    const { auth, managedId, world, logger } = build();
    const hash = await bcrypt.hash('Current123!', 4);
    Object.assign(world.stub.docs.get(managedId)!, { passwordHash: hash });
    await expect(auth.changePassword(managedId, dto)).rejects.toBeInstanceOf(ForbiddenException);
    expect(world.stub.docs.get(managedId)?.passwordHash).toBe(hash);
    expect(logger.warn).toHaveBeenCalled();
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('Current123!');
  });

  it('normal user: the change works and sets tokensValidAfter', async () => {
    const { auth, normalId, world } = build();
    Object.assign(world.stub.docs.get(normalId)!, { passwordHash: await bcrypt.hash('Current123!', 4) });
    await auth.changePassword(normalId, dto);
    expect(new Date(world.stub.docs.get(normalId)?.tokensValidAfter as Date).getTime()).toBeGreaterThan(0);
  });
});

describe('admin delete and role update on a managed user', () => {
  it('adminDeleteUser refuses, writes nothing, publishes nothing', async () => {
    const { world, managedId } = build();
    const before = JSON.stringify(world.stub.docs.get(managedId));
    await expect(world.svc.adminDeleteUser(managedId)).rejects.toBeInstanceOf(CredentialManagedError);
    expect(JSON.stringify(world.stub.docs.get(managedId))).toBe(before);
    expect(world.events.envelopes.some((e) => e.eventType === 'user.deleted')).toBe(false);
  });

  it('adminUpdateUser refuses a role change and leaves the roles as they were', async () => {
    const { world, managedId } = build();
    const before = JSON.stringify(world.stub.docs.get(managedId)?.roles);
    await expect(world.svc.adminUpdateUser(managedId, { roles: [] } as never)).rejects.toBeInstanceOf(CredentialManagedError);
    expect(JSON.stringify(world.stub.docs.get(managedId)?.roles)).toBe(before);
  });

  it('is refused through the controller too', async () => {
    const { world, managedId } = build();
    const controller = new UsersController(world.svc);
    await expect(controller.adminDeleteUser(managedId)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.adminUpdateUser(managedId, { roles: ['admin'] } as never)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('normal users: delete and role update work as before', async () => {
    const { world, normalId } = build();
    const controller = new UsersController(world.svc);
    await controller.adminUpdateUser(normalId, { roles: ['admin'] } as never);
    await controller.adminDeleteUser(normalId);
    expect(world.stub.docs.get(normalId)?.deletedAt).toBeTruthy();
  });
});

describe('refresh token and tokensValidAfter', () => {
  const sign = (jwt: JwtService, sub: string, iatSeconds: number) =>
    jwt.sign({ sub, email: 'x@example.com', roles: [], iat: iatSeconds }, { secret: 'refresh-secret', expiresIn: '7d' });
  const nowSeconds = () => Math.floor(Date.now() / 1000);

  it('refuses a refresh token issued before tokensValidAfter, accepts one issued after', async () => {
    const { auth, jwt, normalId, world } = build();
    const validAfter = new Date((nowSeconds() - 100) * 1000);
    await world.svc.setTokensValidAfter(normalId, validAfter);
    await expect(auth.refreshToken({ refreshToken: sign(jwt, normalId, nowSeconds() - 200) } as never)).rejects.toBeInstanceOf(UnauthorizedException);
    const ok = await auth.refreshToken({ refreshToken: sign(jwt, normalId, nowSeconds() - 50) } as never);
    expect(ok.accessToken).toBeTruthy();
  });

  it('a token issued in the same second as tokensValidAfter stays valid (whole-second comparison)', async () => {
    const { auth, jwt, normalId, world } = build();
    const at = new Date();
    await world.svc.setTokensValidAfter(normalId, at);
    const ok = await auth.refreshToken({ refreshToken: sign(jwt, normalId, Math.floor(at.getTime() / 1000)) } as never);
    expect(ok.accessToken).toBeTruthy();
  });

  it('a user without tokensValidAfter is unaffected', async () => {
    const { auth, jwt, normalId } = build();
    const ok = await auth.refreshToken({ refreshToken: sign(jwt, normalId, nowSeconds() - 5000) } as never);
    expect(ok.accessToken).toBeTruthy();
  });

  it('after a password reset, a refresh token issued before it is refused', async () => {
    const { auth, jwt, normalId, addToken } = build();
    const old = sign(jwt, normalId, nowSeconds() - 30);
    const reset = await auth.resetPassword({ token: addToken(normalId), password: 'NewPassword123!', confirmPassword: 'NewPassword123!' } as never);
    await expect(auth.refreshToken({ refreshToken: old } as never)).rejects.toBeInstanceOf(UnauthorizedException);
    // the tokens minted by the reset itself keep working
    await expect(auth.refreshToken({ refreshToken: reset.refreshToken } as never)).resolves.toBeDefined();
  });

  it('after a password change, a refresh token issued before it is refused', async () => {
    const { auth, jwt, normalId, world } = build();
    Object.assign(world.stub.docs.get(normalId)!, { passwordHash: await bcrypt.hash('Current123!', 4) });
    const old = sign(jwt, normalId, nowSeconds() - 30);
    await auth.changePassword(normalId, { currentPassword: 'Current123!', newPassword: 'NewPassword123!' } as never);
    await expect(auth.refreshToken({ refreshToken: old } as never)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('a token with no iat is refused when tokensValidAfter is set', async () => {
    const { auth, jwt, normalId, world } = build();
    await world.svc.setTokensValidAfter(normalId, new Date());
    const noIat = jwt.sign({ sub: normalId, noTimestamp: true } as never, { secret: 'refresh-secret', noTimestamp: true } as never);
    await expect(auth.refreshToken({ refreshToken: noIat } as never)).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

