import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@mikro-orm/nestjs';
import { ObjectId } from '@mikro-orm/mongodb';
import { EntityRepository } from '@mikro-orm/mongodb';
import { publishUserDeleted } from '@thonnas/contracts';
import type { DomainEventEnvelope, ThonnasEvents, ThonnasMetrics } from '@thonnas/contracts';
import { User } from './user.entity';
import { USER_EVENTS } from './events/user.events';
import { TM_USER_EVENTS_IMPL, TM_USER_METRICS_IMPL } from './tm-user.tokens';
import { UpdateUserDto } from './dto/update-user.dto';
import { AdminUpdateUserDto } from './dto/admin-update-user.dto';
import { CurrentUserPayload } from './auth/decorators/current-user.decorator';
import {
  defaultIdentityRoles,
  renameLegacyUserBagFields,
  replaceIdentityRoleKeys,
} from './jwt-roles';
import { persistFlushOnPrimary } from './persist-flush-on-primary';
import { PasswordResetToken } from './auth/password-reset-token.entity';
import { assertNotCredentialManaged, isCredentialManaged } from './credential-managed';
import { PERSONAL_ATTRIBUTE_KEYS, softDeletePipeline, unusableCredentials, type PersonalAttributeKey } from './user-soft-delete';

/** The part of a MongoDB collection this service uses (kept narrow so tests can fake it). */
export interface MongoCollectionLike {
  updateOne(
    filter: Record<string, unknown>,
    update: Record<string, unknown> | unknown[],
  ): Promise<{ matchedCount: number }>;
  findOne(filter: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
  deleteMany(filter: Record<string, unknown>): Promise<unknown>;
}

@Injectable()
export class UsersService implements OnModuleInit {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    @InjectRepository(User)
    private readonly userRepository: EntityRepository<User>,
    @Inject(TM_USER_EVENTS_IMPL)
    private readonly thonnasEvents: ThonnasEvents,
    @Inject(TM_USER_METRICS_IMPL)
    private readonly thonnasMetrics: ThonnasMetrics,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      const em = this.userRepository.getEntityManager() as {
        getConnection?: () => {
          getCollection?: (name: string) => {
            updateMany: (filter: Record<string, unknown>, update: unknown) => Promise<unknown>;
          };
        };
      };
      const collection = em.getConnection?.().getCollection?.('users');
      if (collection) {
        await renameLegacyUserBagFields(collection);
      }
    } catch {
      // unit tests and hosts without a native Mongo collection
    }
  }

  // @intent Build portable domain envelope for user aggregate events (FEAT-019)
  private userDomainEnvelope<T>(userId: string, eventType: string, payload: T): DomainEventEnvelope<T> {
    return {
      aggregateId: userId,
      eventType,
      payload,
      occurredAt: new Date().toISOString(),
    };
  }

  async createUser(email: string, passwordHash: string, salt: string, firstName?: string): Promise<User> {
    // Check if user already exists
    const existingUser = await this.userRepository.findOne({ email });
    if (existingUser) {
      throw new ConflictException('User with this email already exists');
    }

    // Create user
    const user = this.userRepository.create({
      email,
      firstName,
      passwordHash,
      salt,
      isEmailVerified: false,
      roles: defaultIdentityRoles(),
    });

    await persistFlushOnPrimary(this.userRepository.getEntityManager(), user);

    const userId = user._id.toString();
    const registeredPayload = {
      email: user.email,
      userId,
      ...(firstName ? { firstName } : {}),
    };
    await this.thonnasEvents.publish(
      this.userDomainEnvelope(userId, USER_EVENTS.REGISTERED, registeredPayload),
    );
    this.thonnasMetrics.recordCounter(USER_EVENTS.REGISTERED, 1, { aggregate_id: userId });

    return user;
  }

  /**
   * Mark a user's address verified and publish user.email_verified, once.
   * @usecase EmailVerification@1.0.0 -- verify an email address (US-62, AC-62.2, AC-62.4)
   * @intent Flip the flag in one conditional update so two clicks publish once
   * @returns true when this call verified the address, false when it already was
   */
  async markEmailVerified(userId: string, email: string, now: Date = new Date()): Promise<boolean> {
    const changed = await this.userRepository.nativeUpdate(
      { _id: new ObjectId(userId), deletedAt: null, isEmailVerified: false },
      { isEmailVerified: true, emailVerifiedAt: now },
    );
    if (changed < 1) return false;
    try {
      await this.thonnasEvents.publish(
        this.userDomainEnvelope(userId, USER_EVENTS.EMAIL_VERIFIED, { userId, email }),
      );
      this.thonnasMetrics.recordCounter(USER_EVENTS.EMAIL_VERIFIED, 1, { aggregate_id: userId });
    } catch {
      // The address is verified; a lost event is not retried here, so a consumer must be able to re-derive verification from a read (no 500 for a done change)
      this.thonnasMetrics.recordCounter(`${USER_EVENTS.EMAIL_VERIFIED}.publish_failed`, 1, { aggregate_id: userId });
    }
    return true;
  }

  async findById(id: string): Promise<User> {
    // `deletedAt: null` is part of the criteria so a managed (cached) entity of a deleted user cannot answer (D12)
    const user = await this.userRepository.findOne({ _id: new ObjectId(id), deletedAt: null });
    if (!user) {
      throw new NotFoundException('User not found');
    }
    return user;
  }

  async findByEmail(email: string): Promise<User | null> {
    return this.userRepository.findOne({ email, deletedAt: null });
  }

  async updateUser(id: string, updateData: UpdateUserDto, currentUser: CurrentUserPayload): Promise<User> {
    const user = await this.findById(id);

    // Authorization check: users can only update their own data
    if (currentUser.userId !== id) {
      throw new ForbiddenException('You can only update your own user data');
    }

    // Field whitelisting: only allow updating specific fields
    const allowedUpdates: Partial<User> = {};

    if (updateData.firstName !== undefined) {
      allowedUpdates.firstName = updateData.firstName;
    }

    // Apply whitelisted updates
    Object.assign(user, allowedUpdates);
    user.updatedAt = new Date();

    await persistFlushOnPrimary(this.userRepository.getEntityManager(), user);

    const updatedPayload = {
      userId: id,
      email: user.email,
      updatedFields: Object.keys(allowedUpdates),
    };
    await this.thonnasEvents.publish(this.userDomainEnvelope(id, USER_EVENTS.UPDATED, updatedPayload));
    this.thonnasMetrics.recordCounter(USER_EVENTS.UPDATED, 1, { aggregate_id: id });

    return user;
  }

  async adminUpdateUser(id: string, updateData: AdminUpdateUserDto): Promise<User> {
    const user = await this.findById(id);

    // @intent A managed account keeps its roles: any role change is refused here, below every controller (AC-12.7)
    if (updateData.roles !== undefined) this.refuseManaged(user, 'role_update', id);

    // Field whitelisting for admin: allow updating sensitive fields
    const updatedFields: string[] = [];

    if (updateData.firstName !== undefined) {
      user.firstName = updateData.firstName;
      updatedFields.push('firstName');
    }

    if (updateData.roles !== undefined) {
      user.roles = replaceIdentityRoleKeys(user.roles, updateData.roles);
      updatedFields.push('roles');
    }

    if (updateData.isEmailVerified !== undefined) {
      user.isEmailVerified = updateData.isEmailVerified;
      updatedFields.push('isEmailVerified');
    }

    user.updatedAt = new Date();

    await persistFlushOnPrimary(this.userRepository.getEntityManager(), user);

    const adminUpdatedPayload = {
      userId: id,
      email: user.email,
      updatedFields,
    };
    await this.thonnasEvents.publish(
      this.userDomainEnvelope(id, USER_EVENTS.UPDATED, adminUpdatedPayload),
    );
    this.thonnasMetrics.recordCounter(USER_EVENTS.UPDATED, 1, { aggregate_id: id });

    return user;
  }

  /**
   * Soft delete (identity.user.lifecycle): one conditional update replaces the document with its allowlisted tombstone,
   * then `user.deleted` is published with exactly `{ userId, deletedAt }`. A repeat delete changes nothing.
   * @intent Remove every personal value in one write; a failed publish is NOT rolled back (the write already happened)
   */
  async adminDeleteUser(id: string): Promise<void> {
    const userId = new ObjectId(id);
    // @intent A managed account cannot be deleted through the product (AC-12.7); checked before the write, below every controller
    const stored = (await this.rawCollection(User.name).findOne({ _id: userId, deletedAt: null }, { projection: { credentialManaged: 1 } })) as
      | { credentialManaged?: boolean }
      | null;
    if (isCredentialManaged(stored)) this.refuseManaged(stored, 'delete', id);
    const now = this.now();
    const written = await this.writeTombstone(userId, now);
    if (!written) {
      // Unknown id (404) or already deleted (no-op: no event, first deletedAt kept). The token cleanup is idempotent and
      // recovers a crash between the write and the cleanup.
      if (!(await this.rawCollection(User.name).findOne({ _id: userId }, { projection: { _id: 1 } }))) {
        throw new NotFoundException('User not found');
      }
      await this.cleanResetTokens(id);
      return;
    }

    // The stored record changed behind the unit of work: drop the stale managed copy.
    const uow = this.userRepository.getEntityManager().getUnitOfWork?.();
    const managed = uow?.getById<User>(User.name, id);
    if (managed) uow?.unsetIdentity(managed);

    await this.announceDeleted(id, now);
    await this.cleanResetTokens(id);
  }

  // ---- steps of the delete (protected so the spec can build mutants of single steps) ----

  // @intent One instant for a delete; tests replace it
  protected now(): Date {
    return new Date();
  }

  // @intent The update pipeline of D1 to D9
  protected deletePipeline(input: { now: Date; passwordHash: string; salt: string }): unknown[] {
    return softDeletePipeline({ ...input, personalKeys: this.personalAttributeKeys() });
  }

  // @intent Attribute keys a delete removes (D5); empty here, a project overrides it
  protected personalAttributeKeys(): ReadonlyArray<PersonalAttributeKey> {
    return PERSONAL_ATTRIBUTE_KEYS;
  }

  // @intent The one conditional write; false when no live document matched (unknown or already deleted)
  protected async writeTombstone(userId: ObjectId, now: Date): Promise<boolean> {
    const { passwordHash, salt } = unusableCredentials();
    const result = await this.rawCollection(User.name).updateOne(
      { _id: userId, deletedAt: null },
      this.deletePipeline({ now, passwordHash, salt }),
    );
    return result.matchedCount > 0;
  }

  // @intent Announce after the write with exactly { userId, deletedAt } (D10)
  protected async announceDeleted(id: string, now: Date): Promise<void> {
    try {
      await publishUserDeleted(this.thonnasEvents, { userId: id, deletedAt: now.toISOString() });
    } catch (error) {
      // The record is already deleted and a repeat delete does not publish again: make the lost event visible, then fail the call
      this.thonnasMetrics.recordCounter(`${USER_EVENTS.DELETED}.publish_failed`, 1, { aggregate_id: id });
      throw error;
    }
    this.thonnasMetrics.recordCounter(USER_EVENTS.DELETED, 1, { aggregate_id: id });
  }

  // @intent Drop the user's reset tokens (D8); idempotent, so a repeat delete can re-run it
  protected async cleanResetTokens(id: string): Promise<void> {
    await this.rawCollection(PasswordResetToken.name).deleteMany({ userId: id });
  }

  // @intent The raw collection of an entity (the ORM cannot express the pipeline update)
  private rawCollection(entityName: string): MongoCollectionLike {
    const em = this.userRepository.getEntityManager();
    const name = em.getMetadata().get(entityName).collection;
    return (em.getConnection() as unknown as { getCollection: (n: string) => MongoCollectionLike }).getCollection(name);
  }

  async getAllUsers(): Promise<User[]> {
    return this.userRepository.find({ deletedAt: null });
  }

  /**
   * @intent Read-only access to one namespace of the generic `attributes` bag, for callers
   * (e.g. marketplace-identity's preferences endpoint) that must not reach into the user
   * repository directly across a module boundary. Mirrors the namespaced-bag shape `attributes`
   * already uses for the project namespaces.
   */
  async getUserAttributeNamespace(id: string, namespace: string): Promise<Record<string, unknown>> {
    const user = await this.findById(id);
    return (user.attributes?.[namespace] ?? {}) as Record<string, unknown>;
  }

  /**
   * @intent Replace one namespace of the `attributes` bag without touching anything else on the user. The write is one atomic
   * `$set` on `attributes.<namespace>`: loading the user, assigning a new `attributes` object and flushing the whole entity let a
   * concurrent write to the same record (the first authenticated requests, a role change) overwrite the namespace, which lost the
   * first budget write of a brand-new user (FEAT-003 L-87).
   */
  async updateUserAttributeNamespace(
    id: string,
    namespace: string,
    value: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    if (!/^[A-Za-z0-9_-]+$/.test(namespace)) {
      throw new ConflictException('Invalid attribute namespace');
    }
    const user = await this.findById(id); // keeps the 404 for an unknown user
    const em = this.userRepository.getEntityManager();
    const collectionName = em.getMetadata().get(User.name).collection;
    const collection = (em.getConnection() as unknown as { getCollection: (name: string) => MongoCollectionLike }).getCollection(
      collectionName,
    );
    const now = new Date();
    const byPath = await collection.updateOne(
      { _id: user._id, deletedAt: null, attributes: { $type: 'object' } },
      { $set: { [`attributes.${namespace}`]: value, updatedAt: now } },
    );
    if (byPath.matchedCount === 0) {
      // No attributes object yet (missing or null): create it, only if it is still absent (another writer may have won).
      const created = await collection.updateOne(
        { _id: user._id, deletedAt: null, $or: [{ attributes: null }, { attributes: { $exists: false } }] },
        { $set: { attributes: { [namespace]: value }, updatedAt: now } },
      );
      if (created.matchedCount === 0) {
        const last = await collection.updateOne(
          { _id: user._id, deletedAt: null },
          { $set: { [`attributes.${namespace}`]: value, updatedAt: now } },
        );
        // Nothing matched: the user was deleted after the lookup above, so the value was not saved
        if (last.matchedCount === 0) throw new NotFoundException('User not found');
      }
    }
    // The stored record changed behind the unit of work: drop the stale managed copy so the next read loads it.
    em.getUnitOfWork().unsetIdentity(user);
    return value;
  }

  /**
   * Internal method to update user entity directly
   * Used by system operations like password reset
   */
  async updateUserEntity(user: User): Promise<void> {
    user.updatedAt = new Date();
    await persistFlushOnPrimary(this.userRepository.getEntityManager(), user);
  }

  /**
   * Refuse an action on a managed account: logs the block (no password, no token), counts it, then throws 403.
   * @intent One place for the log and the metric, so every guarded path reports the same way
   */
  refuseManaged(user: { credentialManaged?: boolean | null } | null | undefined, action: string, userId: string): void {
    if (!isCredentialManaged(user)) return;
    this.logger.warn(`Blocked ${action} on a managed-credential account (userId: ${userId})`);
    this.thonnasMetrics.recordCounter('user.credential_managed.blocked', 1, { aggregate_id: userId, action });
    assertNotCredentialManaged(user, action);
  }

  /**
   * Refuse every refresh token issued before `validAfter` (default now). Used by password reset and change, and by a host
   * migration or rotate command. Refresh tokens are stateless, so this instant is the only way to revoke them.
   * @intent Compared in whole seconds with the token's `iat`, so a token minted in the same second as the instant stays valid
   */
  async setTokensValidAfter(userId: string, validAfter: Date = new Date()): Promise<Date> {
    const user = await this.findById(userId);
    user.tokensValidAfter = validAfter;
    user.updatedAt = new Date();
    await persistFlushOnPrimary(this.userRepository.getEntityManager(), user);
    return validAfter;
  }

  /**
   * Update user password with new hash and salt
   * Also publishes password changed event
   * @intent Sets tokensValidAfter, so refresh tokens issued before the change stop working
   */
  async updatePassword(userId: string, newPasswordHash: string, newSalt: string): Promise<void> {
    const user = await this.findById(userId);
    // Backstop under AuthService.changePassword: no caller can set a managed account's password here
    this.refuseManaged(user, 'change_password', userId);
    user.tokensValidAfter = new Date();

    // Update password fields
    user.passwordHash = newPasswordHash;
    user.salt = newSalt;
    user.updatedAt = new Date();

    // Save to database
    await persistFlushOnPrimary(this.userRepository.getEntityManager(), user);

    const passwordPayload = { userId, email: user.email };
    await this.thonnasEvents.publish(
      this.userDomainEnvelope(userId, USER_EVENTS.PASSWORD_CHANGED, passwordPayload),
    );
    this.thonnasMetrics.recordCounter(USER_EVENTS.PASSWORD_CHANGED, 1, { aggregate_id: userId });
  }
}

