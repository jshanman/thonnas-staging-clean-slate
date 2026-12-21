import { Entity, PrimaryKey, Property } from '@mikro-orm/core';
import { ObjectId } from '@mikro-orm/mongodb';

@Entity({ collection: 'password_reset_tokens' })
export class PasswordResetToken {
  @PrimaryKey()
  _id!: ObjectId;

  @Property()
  token!: string;

  @Property()
  userId!: string;

  @Property()
  isUsed: boolean = false;

  @Property()
  expiresAt!: Date;

  @Property()
  createdAt: Date = new Date();

  @Property({ onUpdate: () => new Date() })
  updatedAt: Date = new Date();
}

