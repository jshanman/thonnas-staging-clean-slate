import { Entity, PrimaryKey, Property } from '@mikro-orm/core';
import { ObjectId } from '@mikro-orm/mongodb';

/**
 * Failed-login counter of one key (an account or a client address) for one window.
 * Only a hash of the account and the address text are stored, never a password or a token.
 * A TTL index on `expireAt` (dbt-mongo migration 0003) removes old rows.
 */
@Entity({ collection: 'login_attempts' })
export class LoginAttempt {
  @PrimaryKey()
  _id!: ObjectId;

  @Property({ unique: true })
  key!: string;

  @Property()
  count!: number;

  @Property()
  windowStart!: Date;

  @Property()
  expireAt!: Date;
}

