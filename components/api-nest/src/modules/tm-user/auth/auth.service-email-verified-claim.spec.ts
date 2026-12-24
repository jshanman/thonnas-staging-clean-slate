import { ObjectId } from '@mikro-orm/mongodb';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import { JwtStrategy } from './strategies/jwt.strategy';

jest.mock('bcrypt', () => ({
  genSalt: jest.fn().mockResolvedValue('salt'),
  hash: jest.fn().mockResolvedValue('hash'),
  compare: jest.fn().mockResolvedValue(true),
}));

const CONFIG: Record<string, unknown> = {
  'tm-user.jwt.secret': 's',
  'tm-user.jwt.expiresIn': '15m',
  'tm-user.jwt.refreshSecret': 'r',
  'tm-user.jwt.refreshExpiresIn': '7d',
  'tm-user.passwordReset.webHost': 'http://web',
};

function build(verified: boolean) {
  const user = {
    _id: new ObjectId(),
    email: 'person@example.com',
    firstName: 'P',
    isEmailVerified: verified,
    roles: undefined,
    passwordHash: 'x',
    salt: 's',
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const usersService = {
    createUser: jest.fn().mockResolvedValue(user),
    findByEmail: jest.fn().mockResolvedValue(user),
    findById: jest.fn().mockResolvedValue(user),
    updateUserEntity: jest.fn().mockResolvedValue(undefined),
  };
  const jwtService = {
    sign: jest.fn().mockReturnValue('signed'),
    verify: jest.fn().mockReturnValue({ sub: user._id.toString() }),
  };
  const resetToken = { token: 't', userId: user._id.toString(), expiresAt: new Date(Date.now() + 60_000), isUsed: false };
  const resetRepo = { findOne: jest.fn().mockResolvedValue(resetToken), persistAndFlush: jest.fn() };
  const logger = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  const service = new AuthService(
    usersService as never,
    jwtService as never,
    { get: (k: string, d?: unknown) => (k in CONFIG ? CONFIG[k] : d) } as never,
    { sendVerificationEmail: jest.fn().mockResolvedValue(undefined), sendPasswordChangeConfirmation: jest.fn() } as never,
    { issue: jest.fn().mockResolvedValue({ token: 'T'.repeat(43) }) } as never,
    resetRepo as never,
    logger as never,
    { keysFor: () => ({ account: 'acct:0123456789abcdef' }), assertAllowed: async () => undefined, recordFailure: async () => undefined, clearAccount: async () => undefined } as never,
  );
  return { service, jwtService };
}

/** Payloads of the access and refresh token that were signed. */
const signedPayloads = (jwtService: { sign: jest.Mock }) => jwtService.sign.mock.calls.map(([payload]) => payload);

describe('emailVerified claim on every access-token mint', () => {
  const dto = { email: 'person@example.com', password: 'Password123!', confirmPassword: 'Password123!', termsAccepted: true };

  it.each([true, false])('register mints emailVerified=%s from the user', async (verified) => {
    const { service, jwtService } = build(verified);
    await service.register(dto as never);
    for (const payload of signedPayloads(jwtService)) expect(payload.emailVerified).toBe(verified);
  });

  it.each([true, false])('login mints emailVerified=%s from the user', async (verified) => {
    const { service, jwtService } = build(verified);
    await service.login({ username: 'person@example.com', password: 'Password123!' } as never);
    expect(bcrypt.compare).toHaveBeenCalled();
    for (const payload of signedPayloads(jwtService)) expect(payload.emailVerified).toBe(verified);
  });

  it.each([true, false])('refresh re-reads the user and mints emailVerified=%s', async (verified) => {
    const { service, jwtService } = build(verified);
    await service.refreshToken({ refreshToken: 'old' } as never);
    for (const payload of signedPayloads(jwtService)) expect(payload.emailVerified).toBe(verified);
  });

  it('refresh picks up a verification that happened after the old token was issued', async () => {
    const { service, jwtService } = build(true);
    // the old refresh token carries no (or a false) claim; the new one must say true
    jwtService.verify.mockReturnValue({ sub: 'x', emailVerified: false });
    const usersService = (service as unknown as { usersService: { findById: jest.Mock } }).usersService;
    await service.refreshToken({ refreshToken: 'old' } as never);
    expect(usersService.findById).toHaveBeenCalled();
    expect(signedPayloads(jwtService)[0].emailVerified).toBe(true);
  });

  it.each([true, false])('password reset (auto sign-in) mints emailVerified=%s', async (verified) => {
    const { service, jwtService } = build(verified);
    await service.resetPassword({ token: 't', password: 'Password123!', confirmPassword: 'Password123!' } as never);
    for (const payload of signedPayloads(jwtService)) expect(payload.emailVerified).toBe(verified);
  });
});

describe('JwtStrategy emailVerified', () => {
  const strategy = new JwtStrategy({} as never, { get: () => 'secret' } as never);

  it('passes a true claim on to request.user', async () => {
    await expect(strategy.validate({ sub: 'u', email: 'e@x.y', roles: [], emailVerified: true })).resolves.toMatchObject({
      emailVerified: true,
    });
  });

  it('reads an old token without the claim as not verified', async () => {
    await expect(strategy.validate({ sub: 'u', email: 'e@x.y', roles: [] })).resolves.toMatchObject({ emailVerified: false });
  });

  it('does not accept a non-boolean claim as verified', async () => {
    await expect(
      strategy.validate({ sub: 'u', email: 'e@x.y', roles: [], emailVerified: 'true' }),
    ).resolves.toMatchObject({ emailVerified: false });
  });
});

