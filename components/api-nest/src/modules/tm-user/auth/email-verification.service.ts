import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@mikro-orm/nestjs';
import { EntityRepository, ObjectId } from '@mikro-orm/mongodb';
import { ThonnasConfigService } from '../../../common/thonnas/config';
import { User } from '../user.entity';

/** Bytes of randomness in an emailed token. */
export const EMAIL_VERIFICATION_TOKEN_BYTES = 32;
/** Length of the base64url text of such a token (no padding). */
export const EMAIL_VERIFICATION_TOKEN_LENGTH = 43;
export const DEFAULT_EMAIL_VERIFICATION_EXPIRATION_HOURS = 24;

/** Sends allowed per rolling window, and the window length. */
export const EMAIL_VERIFICATION_MAX_SENDS = 3;
export const EMAIL_VERIFICATION_WINDOW_MS = 3_600_000;

/** Raw collection call used for the atomic pipeline update (the ORM cannot express it). */
type PipelineCollection = {
  updateOne(filter: Record<string, unknown>, update: unknown[]): Promise<{ matchedCount: number }>;
};

export type SendReservation = { allowed: true } | { allowed: false; retryAfterSeconds: number };

export type IssuedEmailVerification = { token: string; tokenHash: string; expiresAt: Date };

/**
 * Token model for email verification: 32 random bytes, only the SHA-256 hash is stored, 24 hour expiry.
 * @usecase EmailVerification@1.0.0 -- issue and check an email verification token (US-62, AC-62.2, AC-62.3)
 */
@Injectable()
export class EmailVerificationService {
  constructor(
    @InjectRepository(User) private readonly users: EntityRepository<User>,
    private readonly config: ThonnasConfigService,
  ) {}

  // @intent Hash a token the same way on issue and on check
  hashToken(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex');
  }

  // @intent Make a fresh token, its hash and its expiry; nothing is stored here
  generate(now: Date = new Date()): IssuedEmailVerification {
    const token = randomBytes(EMAIL_VERIFICATION_TOKEN_BYTES).toString('base64url');
    const hours = Number(
      this.config.get('tm-user.emailVerification.tokenExpirationHours', DEFAULT_EMAIL_VERIFICATION_EXPIRATION_HOURS),
    );
    const validHours = Number.isFinite(hours) && hours > 0 ? hours : DEFAULT_EMAIL_VERIFICATION_EXPIRATION_HOURS;
    return {
      token,
      tokenHash: this.hashToken(token),
      expiresAt: new Date(now.getTime() + validHours * 3_600_000),
    };
  }

  // @intent Compare a presented token with a stored hash without leaking timing
  matches(token: string, storedHash: string | undefined): boolean {
    if (!storedHash) return false;
    const presented = Buffer.from(this.hashToken(token), 'utf8');
    const stored = Buffer.from(storedHash, 'utf8');
    return presented.length === stored.length && timingSafeEqual(presented, stored);
  }

  // @intent Treat a missing expiry as expired, so an unissued token never verifies
  isExpired(expiresAt: Date | undefined, now: Date = new Date()): boolean {
    return !expiresAt || expiresAt.getTime() <= now.getTime();
  }

  // @intent Replace the user's token in one atomic write; the old link stops working at once
  async issue(userId: string, now: Date = new Date()): Promise<IssuedEmailVerification> {
    const issued = this.generate(now);
    await this.users.nativeUpdate(
      { _id: new ObjectId(userId), deletedAt: null },
      { emailVerificationTokenHash: issued.tokenHash, emailVerificationExpiresAt: issued.expiresAt },
    );
    return issued;
  }

  /**
   * Count one send against the limit of 3 per hour for an unverified user, in one atomic update.
   * @usecase EmailVerification@1.0.0 -- limit verification resends (US-62, AC-62.3)
   * @intent Allow or refuse a send in one conditional update, never read-then-write
   */
  async reserveSend(userId: string, now: Date = new Date()): Promise<SendReservation> {
    const cutoff = new Date(now.getTime() - EMAIL_VERIFICATION_WINDOW_MS);
    const epoch = new Date(0);
    const windowStart = { $ifNull: ['$emailVerificationWindowStart', epoch] };
    const sentCount = { $ifNull: ['$emailVerificationSentCount', 0] };
    const windowExpired = { $lte: [windowStart, cutoff] };
    const collection = this.collection();
    const result = await collection.updateOne(
      {
        _id: new ObjectId(userId),
        deletedAt: null,
        isEmailVerified: false,
        $expr: { $or: [windowExpired, { $lt: [sentCount, EMAIL_VERIFICATION_MAX_SENDS] }] },
      },
      [
        {
          $set: {
            emailVerificationSentCount: { $cond: [windowExpired, 1, { $add: [sentCount, 1] }] },
            emailVerificationWindowStart: { $cond: [windowExpired, now, '$emailVerificationWindowStart'] },
          },
        },
      ],
    );
    if (result.matchedCount > 0) return { allowed: true };
    const user = await this.users.findOne({ _id: new ObjectId(userId), deletedAt: null });
    const started = user?.emailVerificationWindowStart?.getTime() ?? now.getTime();
    const wait = Math.ceil((started + EMAIL_VERIFICATION_WINDOW_MS - now.getTime()) / 1000);
    return { allowed: false, retryAfterSeconds: Math.max(1, wait) };
  }

  // @intent Reach the raw users collection for the pipeline update
  private collection(): PipelineCollection {
    const em = this.users.getEntityManager();
    const name = em.getMetadata().get(User.name).collection;
    return (em.getConnection() as unknown as { getCollection: (n: string) => PipelineCollection }).getCollection(name);
  }

  // @intent Find the user of a presented token by its hash, then compare in constant time
  async findByToken(token: string): Promise<User | null> {
    const user = await this.users.findOne({ emailVerificationTokenHash: this.hashToken(token), deletedAt: null });
    return user && this.matches(token, user.emailVerificationTokenHash) ? user : null;
  }
}

