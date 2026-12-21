import { Entity, PrimaryKey, Property } from '@mikro-orm/core';
import { ObjectId } from '@mikro-orm/mongodb';
import type { RoleBag } from './jwt-roles';

@Entity({ collection: 'users' })
export class User {
  @PrimaryKey()
  _id!: ObjectId;

  @Property({ unique: true })
  email!: string;

  @Property({ nullable: true })
  firstName?: string;

  @Property()
  passwordHash!: string;

  @Property()
  salt!: string;

  @Property()
  isEmailVerified: boolean = false;

  // @intent Keep only the SHA-256 hash of the emailed token; the token itself is never stored
  @Property({ nullable: true })
  emailVerificationTokenHash?: string;

  @Property({ nullable: true })
  emailVerificationExpiresAt?: Date;

  @Property({ nullable: true })
  emailVerifiedAt?: Date;

  // @intent Resend limit state: sends counted since the window started (kept on the user document)
  @Property({ nullable: true })
  emailVerificationSentCount?: number;

  @Property({ nullable: true })
  emailVerificationWindowStart?: Date;

  @Property()
  createdAt: Date = new Date();

  @Property({ onUpdate: () => new Date() })
  updatedAt: Date = new Date();

  @Property({ version: true })
  version!: number;

  @Property({ type: 'json', nullable: true })
  attributes?: Record<string, Record<string, unknown>>;

  @Property({ type: 'json', nullable: true })
  roles?: RoleBag;

  // @intent Soft delete marker (identity.user.lifecycle): set once by adminDeleteUser; absent or null means not deleted
  @Property({ nullable: true })
  deletedAt?: Date;
}

