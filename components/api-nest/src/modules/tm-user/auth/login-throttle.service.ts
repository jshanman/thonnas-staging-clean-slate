import { createHash } from 'crypto';
import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@mikro-orm/nestjs';
import { EntityRepository } from '@mikro-orm/mongodb';
import { ThonnasConfigService } from '../../../common/thonnas/config';
import { LoginAttempt } from './login-attempt.entity';

export const DEFAULT_LOGIN_MAX_FAILURES_PER_ACCOUNT = 10;
export const DEFAULT_LOGIN_MAX_FAILURES_PER_ADDRESS = 10;
export const DEFAULT_LOGIN_WINDOW_MINUTES = 15;

/** The keys one login attempt counts against: the account and, when known, the client address. */
export type LoginThrottleKeys = { account: string; address?: string };

/** The part of a MongoDB collection this service uses (kept narrow so tests can fake it). */
export interface LoginAttemptCollection {
  findOne(filter: Record<string, unknown>): Promise<{ count: number; windowStart: Date } | null>;
  updateOne(
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
    options?: { upsert?: boolean },
  ): Promise<{ matchedCount: number }>;
  deleteOne(filter: Record<string, unknown>): Promise<unknown>;
}

/** Too many failed logins: answers 429; the controller turns `retryAfterSeconds` into the Retry-After header. */
export class LoginThrottledException extends HttpException {
  constructor(readonly retryAfterSeconds: number) {
    super(
      {
        code: 'too_many_requests',
        message: 'Too many failed login attempts, try again later',
        details: { retryAfterSeconds },
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

/**
 * Limit of failed logins per account and per client address in a window (default 10 per 15 minutes). Not a lock: the
 * window ends by itself, so nobody can lock an account out for good.
 * @intent The attempt that reaches the limit already answers 429; blocked attempts are not counted, so the window never grows
 */
@Injectable()
export class LoginThrottleService {
  constructor(
    @InjectRepository(LoginAttempt) private readonly attempts: EntityRepository<LoginAttempt>,
    private readonly config: ThonnasConfigService,
  ) {}

  // @intent Build the keys from the typed email and the client address; only hashes of the email are stored
  keysFor(email: string, clientAddress?: string): LoginThrottleKeys {
    const account = `acct:${createHash('sha256').update(String(email ?? '').trim().toLowerCase(), 'utf8').digest('hex')}`;
    const address = clientAddress ? `addr:${String(clientAddress).trim().toLowerCase()}` : undefined;
    return { account, address };
  }

  // @intent Throw 429 when a key is already at its limit inside the window; reads only
  async assertAllowed(keys: LoginThrottleKeys, now: Date = new Date()): Promise<void> {
    let wait = 0;
    for (const { key, limit } of this.entries(keys)) {
      const row = await this.collection().findOne({ key });
      wait = Math.max(wait, this.waitSeconds(row, limit, now));
    }
    if (wait > 0) throw new LoginThrottledException(wait);
  }

  /**
   * Count one failed login on every key. Throws 429 when this failure reaches a limit.
   * @intent One conditional increment inside the window; a first failure or an expired window starts a new window
   */
  async recordFailure(keys: LoginThrottleKeys, now: Date = new Date()): Promise<void> {
    let wait = 0;
    for (const { key, limit } of this.entries(keys)) {
      const row = await this.increment(key, now);
      wait = Math.max(wait, this.waitSeconds(row, limit, now));
    }
    if (wait > 0) throw new LoginThrottledException(wait);
  }

  // @intent A good login clears the account counter only; the address counter stays, so a valid account cannot wash it
  async clearAccount(keys: LoginThrottleKeys): Promise<void> {
    await this.collection().deleteOne({ key: keys.account });
  }

  private entries(keys: LoginThrottleKeys): Array<{ key: string; limit: number }> {
    const list = [{ key: keys.account, limit: this.limit('maxFailuresPerAccount', DEFAULT_LOGIN_MAX_FAILURES_PER_ACCOUNT) }];
    if (keys.address) {
      list.push({ key: keys.address, limit: this.limit('maxFailuresPerAddress', DEFAULT_LOGIN_MAX_FAILURES_PER_ADDRESS) });
    }
    return list;
  }

  private limit(name: string, fallback: number): number {
    const value = Number(this.config.get(`tm-user.loginThrottle.${name}`, fallback));
    return Number.isInteger(value) && value > 0 ? value : fallback;
  }

  private windowMs(): number {
    const minutes = Number(this.config.get('tm-user.loginThrottle.windowMinutes', DEFAULT_LOGIN_WINDOW_MINUTES));
    return (Number.isFinite(minutes) && minutes > 0 ? minutes : DEFAULT_LOGIN_WINDOW_MINUTES) * 60_000;
  }

  // @intent Seconds until the window of a key at its limit ends; 0 when the key is under the limit or the window is over
  private waitSeconds(row: { count: number; windowStart: Date } | null, limit: number, now: Date): number {
    if (!row || row.count < limit) return 0;
    const end = new Date(row.windowStart).getTime() + this.windowMs();
    return end > now.getTime() ? Math.max(1, Math.ceil((end - now.getTime()) / 1000)) : 0;
  }

  // @intent Increment inside the window, else start a new one; a lost race on the unique key retries once
  private async increment(key: string, now: Date): Promise<{ count: number; windowStart: Date }> {
    const collection = this.collection();
    const windowMs = this.windowMs();
    const cutoff = new Date(now.getTime() - windowMs);
    for (let attempt = 0; attempt < 2; attempt++) {
      const inside = await collection.updateOne({ key, windowStart: { $gt: cutoff } }, { $inc: { count: 1 } });
      if (inside.matchedCount === 0) {
        try {
          await collection.updateOne(
            { key },
            { $set: { count: 1, windowStart: now, expireAt: new Date(now.getTime() + windowMs * 2) } },
            { upsert: true },
          );
        } catch (error) {
          if (attempt === 0 && (error as { code?: number })?.code === 11000) continue;
          throw error;
        }
      }
      const row = await collection.findOne({ key });
      if (row) return row;
    }
    return { count: 1, windowStart: now };
  }

  // @intent Reach the raw collection (the counters use atomic operators the ORM cannot express)
  private collection(): LoginAttemptCollection {
    const em = this.attempts.getEntityManager();
    const name = em.getMetadata().get(LoginAttempt.name).collection;
    return (em.getConnection() as unknown as { getCollection: (n: string) => LoginAttemptCollection }).getCollection(name);
  }
}

