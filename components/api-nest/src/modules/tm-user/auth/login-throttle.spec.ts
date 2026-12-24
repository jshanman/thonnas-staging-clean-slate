import { HttpException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { LoginThrottledException, LoginThrottleService, type LoginAttemptCollection } from './login-throttle.service';
import { World } from '../user-soft-delete.test-support';

/**
 * Failed-login limit (FEAT-008 AC-12.9): per account and per client address, 429 with Retry-After, never a permanent lock.
 * The counters live in a fake collection that applies the few operators the service uses.
 */

class FakeAttempts implements LoginAttemptCollection {
  readonly rows = new Map<string, { key: string; count: number; windowStart: Date; expireAt?: Date }>();
  async findOne(filter: Record<string, unknown>) {
    return this.rows.get(String(filter.key)) ?? null;
  }
  async updateOne(filter: Record<string, unknown>, update: Record<string, any>, options: { upsert?: boolean } = {}) {
    const row = this.rows.get(String(filter.key));
    const gt = (filter.windowStart as { $gt?: Date } | undefined)?.$gt;
    if (row && (!gt || row.windowStart.getTime() > gt.getTime())) {
      if (update.$inc) row.count += update.$inc.count;
      if (update.$set) Object.assign(row, update.$set);
      return { matchedCount: 1 };
    }
    if (!gt && row) {
      Object.assign(row, update.$set);
      return { matchedCount: 1 };
    }
    if (options.upsert) {
      this.rows.set(String(filter.key), { key: String(filter.key), ...update.$set });
    }
    return { matchedCount: 0 };
  }
  async deleteOne(filter: Record<string, unknown>) {
    this.rows.delete(String(filter.key));
  }
}

const START = new Date('2026-12-06T10:00:00.000Z');
const LIMIT = 3;

function build(limitConfig: Record<string, unknown> = {}) {
  const attempts = new FakeAttempts();
  const config = {
    get: (k: string, d?: unknown) => {
      const all: Record<string, unknown> = {
        'tm-user.loginThrottle.maxFailuresPerAccount': LIMIT,
        'tm-user.loginThrottle.maxFailuresPerAddress': LIMIT,
        'tm-user.loginThrottle.windowMinutes': 15,
        'tm-user.jwt.secret': 's',
        'tm-user.jwt.refreshSecret': 'r',
        'tm-user.jwt.expiresIn': '15m',
        'tm-user.jwt.refreshExpiresIn': '7d',
        ...limitConfig,
      };
      return k in all ? all[k] : d;
    },
  };
  const repo = {
    getEntityManager: () => ({
      getMetadata: () => ({ get: () => ({ collection: 'login_attempts' }) }),
      getConnection: () => ({ getCollection: () => attempts }),
    }),
  };
  const throttle = new LoginThrottleService(repo as never, config as never);
  const world = new World();
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  const auth = new AuthService(
    world.svc,
    new JwtService({ secret: 's' }),
    config as never,
    world.authEmail as never,
    world.verification(),
    { find: async () => [] } as never,
    logger as never,
    throttle,
  );
  return { attempts, throttle, world, auth, logger, config };
}

async function seedUser(world: World, email: string, password: string) {
  return world.seedOther({ email, passwordHash: await bcrypt.hash(password, 4) });
}

const login = (auth: AuthService, username: string, password: string, clientAddress?: string) =>
  auth.login({ username, password } as never, { clientAddress }).catch((e) => e);

describe('login throttle', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: START, doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'queueMicrotask'] });
  });
  afterEach(() => jest.useRealTimers());

  it('answers 401 for failures below the limit and 429 with a retry time at the limit (per account)', async () => {
    const { auth, world } = build();
    await seedUser(world, 'a@example.com', 'Right123!');
    for (let n = 1; n < LIMIT; n++) {
      expect(await login(auth, 'a@example.com', 'wrong', `10.0.0.${n}`)).toBeInstanceOf(UnauthorizedException);
    }
    const blocked = await login(auth, 'a@example.com', 'wrong', '10.0.0.99');
    expect(blocked).toBeInstanceOf(LoginThrottledException);
    expect(blocked.getStatus()).toBe(429);
    expect(blocked.retryAfterSeconds).toBe(15 * 60);
    // the right password is not accepted while the account is blocked, and the block does not extend the window
    const again = await login(auth, 'a@example.com', 'Right123!', '10.0.0.5');
    expect(again).toBeInstanceOf(LoginThrottledException);
    expect(again.retryAfterSeconds).toBe(15 * 60);
  });

  it('answers 429 at the limit for one client address across different accounts', async () => {
    const { auth } = build();
    for (let n = 1; n < LIMIT; n++) {
      expect(await login(auth, `user${n}@example.com`, 'wrong', '203.0.113.7')).toBeInstanceOf(UnauthorizedException);
    }
    const blocked = await login(auth, 'user99@example.com', 'wrong', '203.0.113.7');
    expect(blocked).toBeInstanceOf(LoginThrottledException);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('counts an unknown email like a known one (no way to tell them apart)', async () => {
    const { auth } = build();
    for (let n = 1; n < LIMIT; n++) await login(auth, 'ghost@example.com', 'wrong', `10.1.0.${n}`);
    expect(await login(auth, 'ghost@example.com', 'wrong', '10.1.0.99')).toBeInstanceOf(LoginThrottledException);
  });

  it("a success for another user and address is never blocked by other users' failures", async () => {
    const { auth, world } = build();
    await seedUser(world, 'good@example.com', 'Right123!');
    for (let n = 0; n < LIMIT + 2; n++) await login(auth, 'victim@example.com', 'wrong', '198.51.100.1');
    const ok = await login(auth, 'good@example.com', 'Right123!', '192.0.2.50');
    expect(ok.accessToken).toBeTruthy();
  });

  it('a success clears the account counter but not the address counter', async () => {
    const { auth, world, attempts } = build();
    await seedUser(world, 'a@example.com', 'Right123!');
    await login(auth, 'a@example.com', 'wrong', '192.0.2.1');
    expect(attempts.rows.size).toBe(2);
    const ok = await login(auth, 'a@example.com', 'Right123!', '192.0.2.1');
    expect(ok.accessToken).toBeTruthy();
    expect([...attempts.rows.keys()].filter((k) => k.startsWith('acct:'))).toHaveLength(0);
    expect([...attempts.rows.keys()].filter((k) => k.startsWith('addr:'))).toHaveLength(1);
  });

  it('the limit resets after the window', async () => {
    const { auth, world } = build();
    await seedUser(world, 'a@example.com', 'Right123!');
    for (let n = 0; n < LIMIT; n++) await login(auth, 'a@example.com', 'wrong', '192.0.2.9');
    expect(await login(auth, 'a@example.com', 'Right123!', '192.0.2.9')).toBeInstanceOf(LoginThrottledException);
    jest.setSystemTime(new Date(START.getTime() + 15 * 60_000 + 1000));
    const ok = await login(auth, 'a@example.com', 'Right123!', '192.0.2.9');
    expect(ok.accessToken).toBeTruthy();
  });

  it('a failure after the window starts a new window instead of blocking at once', async () => {
    const { auth } = build();
    for (let n = 0; n < LIMIT; n++) await login(auth, 'a@example.com', 'wrong', '192.0.2.9');
    jest.setSystemTime(new Date(START.getTime() + 16 * 60_000));
    expect(await login(auth, 'a@example.com', 'wrong', '192.0.2.9')).toBeInstanceOf(UnauthorizedException);
  });

  it('reads the numbers from the config keys', async () => {
    const { auth } = build({ 'tm-user.loginThrottle.maxFailuresPerAccount': 1, 'tm-user.loginThrottle.windowMinutes': 1 });
    const blocked = await login(auth, 'a@example.com', 'wrong', '192.0.2.77');
    expect(blocked).toBeInstanceOf(LoginThrottledException);
    expect(blocked.retryAfterSeconds).toBe(60);
  });

  it('logs failed and blocked logins without a password, a token or the plain email', async () => {
    const { auth, logger } = build();
    for (let n = 0; n < LIMIT + 1; n++) await login(auth, 'secret.person@example.com', 'hunter2-password', '192.0.2.3');
    const text = JSON.stringify(logger.warn.mock.calls);
    expect(logger.warn.mock.calls.length).toBeGreaterThan(0);
    expect(text).not.toContain('hunter2-password');
    expect(text).not.toContain('secret.person');
  });

  it('stores only a hash of the email', async () => {
    const { auth, attempts } = build();
    await login(auth, 'Secret.Person@Example.com', 'wrong', '192.0.2.3');
    const keys = [...attempts.rows.keys()].join(' ');
    expect(keys).not.toMatch(/secret/i);
    expect(keys).toMatch(/^acct:[0-9a-f]{64}/);
  });
});

describe('login controller', () => {
  it('sets Retry-After on a 429 and passes the client address', async () => {
    const authService = { login: jest.fn().mockRejectedValue(new LoginThrottledException(321)) };
    const controller = new AuthController(authService as never);
    const res = { setHeader: jest.fn() };
    await expect(controller.login({ username: 'a@example.com', password: 'x' } as never, { ip: '203.0.113.9' }, res)).rejects.toBeInstanceOf(HttpException);
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '321');
    expect(authService.login).toHaveBeenCalledWith(expect.anything(), { clientAddress: '203.0.113.9' });
  });

  it('does not set Retry-After on a plain 401', async () => {
    const authService = { login: jest.fn().mockRejectedValue(new UnauthorizedException()) };
    const controller = new AuthController(authService as never);
    const res = { setHeader: jest.fn() };
    await expect(controller.login({ username: 'a', password: 'x' } as never, { ip: '1.1.1.1' }, res)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(res.setHeader).not.toHaveBeenCalled();
  });
});

