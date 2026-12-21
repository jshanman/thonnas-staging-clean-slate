import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@mikro-orm/nestjs';
import { ObjectId } from '@mikro-orm/mongodb';
import { EntityRepository } from '@mikro-orm/mongodb';
import { NotFoundException, ConflictException } from '@nestjs/common';
import { UsersService } from './users.service';
import { User } from './user.entity';
import { TM_USER_EVENTS_IMPL, TM_USER_METRICS_IMPL } from './tm-user.tokens';
import { USER_EVENTS } from './events/user.events';
import type { ThonnasEvents, ThonnasMetrics } from '@thonnas/contracts';

describe('UsersService', () => {
  let service: UsersService;
  let userRepository: jest.Mocked<EntityRepository<User>>;
  let thonnasEvents: jest.Mocked<ThonnasEvents>;
  let thonnasMetrics: jest.Mocked<ThonnasMetrics>;

  const mockUser = {
    _id: new ObjectId(),
    email: 'test@example.com',
    passwordHash: 'hashed-password',
    salt: 'salt',
    roles: { user: { user: {} } },
    isEmailVerified: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    version: 1,
  } as User;

  beforeEach(async () => {
    const persist = jest.fn();
    const transactional = jest.fn(async (cb: (em: { persist: typeof persist }) => Promise<void> | void) => {
      await cb({ persist });
    });
    const mockUserRepository = {
      findOne: jest.fn(),
      findAll: jest.fn(),
      find: jest.fn(),
      create: jest.fn(),
      persistAndFlush: jest.fn(),
      removeAndFlush: jest.fn(),
      getEntityManager: jest.fn(() => ({ transactional })),
    };

    const mockThonnasEvents: jest.Mocked<ThonnasEvents> = {
      publish: jest.fn().mockResolvedValue(undefined),
    };

    const mockThonnasMetrics: jest.Mocked<ThonnasMetrics> = {
      recordCounter: jest.fn(),
      addEvent: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        {
          provide: getRepositoryToken(User),
          useValue: mockUserRepository,
        },
        {
          provide: TM_USER_EVENTS_IMPL,
          useValue: mockThonnasEvents,
        },
        {
          provide: TM_USER_METRICS_IMPL,
          useValue: mockThonnasMetrics,
        },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
    userRepository = module.get(getRepositoryToken(User));
    thonnasEvents = module.get(TM_USER_EVENTS_IMPL);
    thonnasMetrics = module.get(TM_USER_METRICS_IMPL);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('createUser', () => {
    it('should create a new user successfully', async () => {
      const email = 'newuser@example.com';
      const passwordHash = 'hashed-password';
      const salt = 'salt';

      userRepository.findOne.mockResolvedValue(null);
      userRepository.create.mockReturnValue(mockUser);
      userRepository.persistAndFlush.mockResolvedValue(undefined);
      const result = await service.createUser(email, passwordHash, salt);

      expect(result).toEqual(mockUser);
      expect(userRepository.findOne).toHaveBeenCalledWith({ email });
      expect(userRepository.create).toHaveBeenCalledWith({
        email,
        firstName: undefined,
        passwordHash,
        salt,
        isEmailVerified: false,
        roles: { user: { user: {} } },
      });
      expect(userRepository.getEntityManager).toHaveBeenCalled();
      expect(userRepository.persistAndFlush).not.toHaveBeenCalled();
      const uid = mockUser._id.toString();
      expect(thonnasEvents.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          aggregateId: uid,
          eventType: USER_EVENTS.REGISTERED,
          payload: { email: mockUser.email, userId: uid },
          occurredAt: expect.any(String),
        }),
      );
      expect(thonnasMetrics.recordCounter).toHaveBeenCalledWith(USER_EVENTS.REGISTERED, 1, {
        aggregate_id: uid,
      });
    });

    it('should throw ConflictException if user already exists', async () => {
      const email = 'existing@example.com';
      const passwordHash = 'hashed-password';
      const salt = 'salt';

      userRepository.findOne.mockResolvedValue(mockUser);

      await expect(service.createUser(email, passwordHash, salt)).rejects.toThrow(
        ConflictException,
      );
      expect(userRepository.findOne).toHaveBeenCalledWith({ email });
      expect(userRepository.create).not.toHaveBeenCalled();
      expect(thonnasEvents.publish).not.toHaveBeenCalled();
      expect(thonnasMetrics.recordCounter).not.toHaveBeenCalled();
    });
  });

  describe('findById', () => {
    it('should return user if found', async () => {
      const userId = new ObjectId().toString();
      userRepository.findOne.mockResolvedValue(mockUser);

      const result = await service.findById(userId);

      expect(result).toEqual(mockUser);
      expect(userRepository.findOne).toHaveBeenCalledWith({ _id: expect.any(ObjectId), deletedAt: null });
    });

    it('should throw NotFoundException if user not found', async () => {
      const userId = new ObjectId().toString();
      userRepository.findOne.mockResolvedValue(null);

      await expect(service.findById(userId)).rejects.toThrow(NotFoundException);
    });
  });

  describe('findByEmail', () => {
    it('should return user if found', async () => {
      const email = 'test@example.com';
      userRepository.findOne.mockResolvedValue(mockUser);

      const result = await service.findByEmail(email);

      expect(result).toEqual(mockUser);
      expect(userRepository.findOne).toHaveBeenCalledWith({ email, deletedAt: null });
    });

    it('should return null if user not found', async () => {
      const email = 'nonexistent@example.com';
      userRepository.findOne.mockResolvedValue(null);

      const result = await service.findByEmail(email);

      expect(result).toBeNull();
    });
  });

  describe('updateUser', () => {
    const userId = new ObjectId().toString();
    const currentUser = {
      userId: userId,
      email: 'test@example.com',
      roles: ['user'],
    };

    it('should update user firstName successfully when user updates their own data', async () => {
      const updateData = { firstName: 'John' };
      const updatedUser = { ...mockUser, firstName: 'John', _id: new ObjectId(userId) };

      userRepository.findOne.mockResolvedValue(updatedUser);
      userRepository.persistAndFlush.mockResolvedValue(undefined);

      const result = await service.updateUser(userId, updateData, currentUser);

      expect(result.firstName).toEqual('John');
      expect(userRepository.findOne).toHaveBeenCalledWith({ _id: expect.any(ObjectId), deletedAt: null });
      expect(userRepository.getEntityManager).toHaveBeenCalled();
      expect(thonnasEvents.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          aggregateId: userId,
          eventType: USER_EVENTS.UPDATED,
          payload: {
            userId,
            email: expect.any(String),
            updatedFields: ['firstName'],
          },
          occurredAt: expect.any(String),
        }),
      );
      expect(thonnasMetrics.recordCounter).toHaveBeenCalledWith(USER_EVENTS.UPDATED, 1, {
        aggregate_id: userId,
      });
    });

    it('should throw ForbiddenException when user tries to update another user\'s data', async () => {
      const otherUserId = new ObjectId().toString();
      const otherUser = { ...mockUser, _id: new ObjectId(otherUserId) };
      const updateData = { firstName: 'John' };

      // Mock findOne to return the other user so authorization check runs
      userRepository.findOne.mockResolvedValue(otherUser);

      await expect(service.updateUser(otherUserId, updateData, currentUser)).rejects.toThrow(
        'You can only update your own user data',
      );
    });

    it('should only update whitelisted fields (firstName)', async () => {
      const updateData = { firstName: 'Jane' };
      const userWithId = { ...mockUser, _id: new ObjectId(userId) };

      userRepository.findOne.mockResolvedValue(userWithId);
      userRepository.persistAndFlush.mockResolvedValue(undefined);

      await service.updateUser(userId, updateData, currentUser);

      expect(thonnasEvents.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          aggregateId: userId,
          eventType: USER_EVENTS.UPDATED,
          payload: expect.objectContaining({
            updatedFields: ['firstName'],
          }),
        }),
      );
      expect(thonnasMetrics.recordCounter).toHaveBeenCalledWith(USER_EVENTS.UPDATED, 1, {
        aggregate_id: userId,
      });
    });

    it('should not update any fields if no whitelisted fields are provided', async () => {
      const updateData = {};
      const userWithId = { ...mockUser, _id: new ObjectId(userId) };

      userRepository.findOne.mockResolvedValue(userWithId);
      userRepository.persistAndFlush.mockResolvedValue(undefined);

      await service.updateUser(userId, updateData, currentUser);

      expect(thonnasEvents.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          aggregateId: userId,
          eventType: USER_EVENTS.UPDATED,
          payload: expect.objectContaining({
            updatedFields: [],
          }),
        }),
      );
      expect(thonnasMetrics.recordCounter).toHaveBeenCalledWith(USER_EVENTS.UPDATED, 1, {
        aggregate_id: userId,
      });
    });

    it('should throw NotFoundException if user not found', async () => {
      const updateData = { firstName: 'John' };

      userRepository.findOne.mockResolvedValue(null);

      await expect(service.updateUser(userId, updateData, currentUser)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('adminUpdateUser', () => {
    const userId = new ObjectId().toString();

    it('should update user firstName successfully', async () => {
      const updateData = { firstName: 'AdminUpdated' };
      const updatedUser = { ...mockUser, firstName: 'AdminUpdated', _id: new ObjectId(userId) };

      userRepository.findOne.mockResolvedValue(updatedUser);
      userRepository.persistAndFlush.mockResolvedValue(undefined);

      const result = await service.adminUpdateUser(userId, updateData);

      expect(result.firstName).toEqual('AdminUpdated');
      expect(userRepository.findOne).toHaveBeenCalledWith({ _id: expect.any(ObjectId), deletedAt: null });
      expect(userRepository.getEntityManager).toHaveBeenCalled();
      expect(thonnasEvents.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          aggregateId: userId,
          eventType: USER_EVENTS.UPDATED,
          payload: {
            userId,
            email: expect.any(String),
            updatedFields: ['firstName'],
          },
          occurredAt: expect.any(String),
        }),
      );
      expect(thonnasMetrics.recordCounter).toHaveBeenCalledWith(USER_EVENTS.UPDATED, 1, {
        aggregate_id: userId,
      });
    });

    it('should update user roles successfully', async () => {
      const updateData = { roles: ['admin', 'user'] };
      const updatedUser = { ...mockUser, _id: new ObjectId(userId) };

      userRepository.findOne.mockResolvedValue(updatedUser);
      userRepository.persistAndFlush.mockResolvedValue(undefined);

      const result = await service.adminUpdateUser(userId, updateData);

      expect(result.roles).toEqual({ user: { admin: {}, user: {} } });
      expect(userRepository.getEntityManager).toHaveBeenCalled();
      expect(thonnasEvents.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          aggregateId: userId,
          eventType: USER_EVENTS.UPDATED,
          payload: {
            userId,
            email: expect.any(String),
            updatedFields: ['roles'],
          },
        }),
      );
      expect(thonnasMetrics.recordCounter).toHaveBeenCalledWith(USER_EVENTS.UPDATED, 1, {
        aggregate_id: userId,
      });
    });

    it('should update user isEmailVerified successfully', async () => {
      const updateData = { isEmailVerified: true };
      const updatedUser = { ...mockUser, isEmailVerified: true, _id: new ObjectId(userId) };

      userRepository.findOne.mockResolvedValue(updatedUser);
      userRepository.persistAndFlush.mockResolvedValue(undefined);

      const result = await service.adminUpdateUser(userId, updateData);

      expect(result.isEmailVerified).toBe(true);
      expect(userRepository.getEntityManager).toHaveBeenCalled();
      expect(thonnasEvents.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          aggregateId: userId,
          eventType: USER_EVENTS.UPDATED,
          payload: {
            userId,
            email: expect.any(String),
            updatedFields: ['isEmailVerified'],
          },
        }),
      );
      expect(thonnasMetrics.recordCounter).toHaveBeenCalledWith(USER_EVENTS.UPDATED, 1, {
        aggregate_id: userId,
      });
    });

    it('should update multiple fields simultaneously', async () => {
      const updateData = { 
        firstName: 'UpdatedName',
        roles: ['admin'],
        isEmailVerified: true,
      };
      const updatedUser = { 
        ...mockUser, 
        firstName: 'UpdatedName',
        isEmailVerified: true,
        _id: new ObjectId(userId),
      };

      userRepository.findOne.mockResolvedValue(updatedUser);
      userRepository.persistAndFlush.mockResolvedValue(undefined);

      const result = await service.adminUpdateUser(userId, updateData);

      expect(result.firstName).toEqual('UpdatedName');
      expect(result.roles).toEqual({ user: { admin: {} } });
      expect(result.isEmailVerified).toBe(true);
      expect(userRepository.getEntityManager).toHaveBeenCalled();
      expect(thonnasEvents.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          aggregateId: userId,
          eventType: USER_EVENTS.UPDATED,
          payload: {
            userId,
            email: expect.any(String),
            updatedFields: expect.arrayContaining(['firstName', 'roles', 'isEmailVerified']),
          },
        }),
      );
      expect(thonnasMetrics.recordCounter).toHaveBeenCalledWith(USER_EVENTS.UPDATED, 1, {
        aggregate_id: userId,
      });
    });

    it('should only update whitelisted fields provided', async () => {
      const updateData = { firstName: 'OnlyName' };
      const userWithId = { ...mockUser, _id: new ObjectId(userId) };

      userRepository.findOne.mockResolvedValue(userWithId);
      userRepository.persistAndFlush.mockResolvedValue(undefined);

      await service.adminUpdateUser(userId, updateData);

      expect(thonnasEvents.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          aggregateId: userId,
          eventType: USER_EVENTS.UPDATED,
          payload: expect.objectContaining({
            updatedFields: ['firstName'],
          }),
        }),
      );
      expect(thonnasMetrics.recordCounter).toHaveBeenCalledWith(USER_EVENTS.UPDATED, 1, {
        aggregate_id: userId,
      });
    });

    it('should not update any fields if no fields are provided', async () => {
      const updateData = {};
      const userWithId = { ...mockUser, _id: new ObjectId(userId) };

      userRepository.findOne.mockResolvedValue(userWithId);
      userRepository.persistAndFlush.mockResolvedValue(undefined);

      await service.adminUpdateUser(userId, updateData);

      expect(thonnasEvents.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          aggregateId: userId,
          eventType: USER_EVENTS.UPDATED,
          payload: expect.objectContaining({
            updatedFields: [],
          }),
        }),
      );
      expect(thonnasMetrics.recordCounter).toHaveBeenCalledWith(USER_EVENTS.UPDATED, 1, {
        aggregate_id: userId,
      });
    });

    it('should throw NotFoundException if user not found', async () => {
      const updateData = { firstName: 'Test' };

      userRepository.findOne.mockResolvedValue(null);

      await expect(service.adminUpdateUser(userId, updateData)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  // adminDeleteUser is a soft delete now: its cases are in user-soft-delete.spec.ts (rules D1 to D15)

  describe('getAllUsers', () => {
    it('should return all users', async () => {
      const users = [mockUser];
      userRepository.find.mockResolvedValue(users);

      const result = await service.getAllUsers();

      expect(result).toEqual(users);
      expect(userRepository.find).toHaveBeenCalledWith({ deletedAt: null });
    });
  });
});


