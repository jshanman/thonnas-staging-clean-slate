import { ObjectId } from '@mikro-orm/mongodb';
import { User } from './user.entity';
import { jwtRolesFromNamespaced } from './jwt-roles';

describe('User Entity', () => {
  let user: User;

  beforeEach(() => {
    user = new User();
    user.email = 'test@example.com';
    user.passwordHash = 'hashedPassword';
    user.salt = 'salt';
  });

  it('should create a user with email, passwordHash and salt', () => {
    expect(user.email).toBe('test@example.com');
    expect(user.passwordHash).toBe('hashedPassword');
    expect(user.salt).toBe('salt');
  });

  it('should leave roles unset until createUser seeds the identity bag', () => {
    expect(user.roles).toBeUndefined();
  });

  it('should not be email verified by default', () => {
    expect(user.isEmailVerified).toBe(false);
  });

  it('should have createdAt and updatedAt set', () => {
    expect(user.createdAt).toBeInstanceOf(Date);
    expect(user.updatedAt).toBeInstanceOf(Date);
  });

  it('should allow setting version', () => {
    user.version = 1;
    expect(user.version).toBe(1);
  });

  it('should allow setting _id', () => {
    const objectId = new ObjectId();
    user._id = objectId;
    expect(user._id).toBeInstanceOf(ObjectId);
    expect(user._id).toEqual(objectId);
  });

  it('should allow setting firstName', () => {
    user.firstName = 'John';
    expect(user.firstName).toBe('John');
  });

  it('should allow undefined firstName', () => {
    expect(user.firstName).toBeUndefined();
  });

  it('should allow changing email verification status', () => {
    user.isEmailVerified = true;
    expect(user.isEmailVerified).toBe(true);
  });

  it('should allow adding multiple identity roles', () => {
    user.roles = { user: { user: {}, admin: {} } };
    expect(user.roles).toEqual({ user: { user: {}, admin: {} } });
  });

  it('should allow updating password hash', () => {
    user.passwordHash = 'newHashedPassword';
    expect(user.passwordHash).toBe('newHashedPassword');
  });

  it('should allow updating salt', () => {
    user.salt = 'newSalt';
    expect(user.salt).toBe('newSalt');
  });

  it('should allow setting emailVerificationTokenHash', () => {
    user.emailVerificationTokenHash = 'hash-123';
    expect(user.emailVerificationTokenHash).toBe('hash-123');
  });

  it('should have the email verification fields unset by default', () => {
    expect(user.emailVerificationTokenHash).toBeUndefined();
    expect(user.emailVerificationExpiresAt).toBeUndefined();
    expect(user.emailVerifiedAt).toBeUndefined();
    expect(user.emailVerificationSentCount).toBeUndefined();
    expect(user.emailVerificationWindowStart).toBeUndefined();
  });

  it('should allow updating updatedAt timestamp', () => {
    const newDate = new Date('2025-12-31');
    user.updatedAt = newDate;
    expect(user.updatedAt).toEqual(newDate);
  });

  it('should allow updating createdAt timestamp', () => {
    const newDate = new Date('2025-01-01');
    user.createdAt = newDate;
    expect(user.createdAt).toEqual(newDate);
  });

  it('should allow namespaced attribute and role maps', () => {
    user.attributes = { sample: { grants: ['tm.starter'] } };
    user.roles = { sample: { subscriber: {} } };
    expect(user.attributes.sample.grants).toEqual(['tm.starter']);
    expect(user.roles.sample.subscriber).toEqual({});
    expect(jwtRolesFromNamespaced(user.roles)).toEqual(['subscriber']);
  });
});


