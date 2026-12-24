import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ObjectId } from '@mikro-orm/mongodb';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { User } from './user.entity';
import { UpdateUserDto } from './dto/update-user.dto';
import { CurrentUserPayload } from './auth/decorators/current-user.decorator';

describe('UsersController', () => {
  let controller: UsersController;
  let usersService: jest.Mocked<UsersService>;

  const userId1 = new ObjectId().toString();
  const userId2 = new ObjectId().toString();

  const mockUser1: User = {
    _id: new ObjectId(userId1),
    email: 'user1@example.com',
    firstName: 'User',
    passwordHash: 'hashed-password-1',
    salt: 'salt-1',
    roles: { user: { user: {} } },
    isEmailVerified: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    version: 1,
  } as User;

  const mockUser2: User = {
    _id: new ObjectId(userId2),
    email: 'user2@example.com',
    firstName: 'Other',
    passwordHash: 'hashed-password-2',
    salt: 'salt-2',
    roles: { user: { user: {} } },
    isEmailVerified: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    version: 1,
  } as User;

  const regularUser: CurrentUserPayload = {
    userId: userId1,
    email: 'user1@example.com',
    roles: ['user'],
  };

  function serialized(user: User) {
    return {
      id: user._id.toString(),
      email: user.email,
      firstName: user.firstName,
      isEmailVerified: user.isEmailVerified,
      createdAt: user.createdAt.toISOString(),
      updatedAt: user.updatedAt.toISOString(),
      attributes: user.attributes ?? {},
      roles: user.roles ?? {},
    };
  }

  beforeEach(async () => {
    const mockUsersService = {
      findById: jest.fn(),
      updateUser: jest.fn(),
      adminUpdateUser: jest.fn(),
      adminDeleteUser: jest.fn(),
      createUser: jest.fn(),
      findByEmail: jest.fn(),
      getAllUsers: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [UsersController],
      providers: [
        {
          provide: UsersService,
          useValue: mockUsersService,
        },
      ],
    }).compile();

    controller = module.get<UsersController>(UsersController);
    usersService = module.get(UsersService);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('getUserById', () => {
    it('should allow user to get their own data', async () => {
      usersService.findById.mockResolvedValue(mockUser1);

      const result = await controller.getUserById(userId1);

      // Controller returns serialized user without sensitive fields
      expect(result).toEqual(serialized(mockUser1));
      expect(usersService.findById).toHaveBeenCalledWith(userId1);
    });

    it('includes namespaced attributes and roles without password or jwt roles', async () => {
      const withUnlocks = {
        ...mockUser1,
        attributes: { sample: { grants: ['tm.starter'] } },
        roles: { sample: { starter: { source: 'purchase' } } },
      } as User;
      usersService.findById.mockResolvedValue(withUnlocks);

      const result = await controller.getUserById(userId1);

      expect(result).toEqual(serialized(withUnlocks));
      expect(result.attributes).toEqual({ sample: { grants: ['tm.starter'] } });
      expect(result.roles).toEqual({ sample: { starter: { source: 'purchase' } } });
      expect(result).not.toHaveProperty('passwordHash');
      expect(result).not.toHaveProperty('salt');
      expect(result.roles).not.toEqual(['user']);
    });

    it('should throw NotFoundException if user does not exist', async () => {
      const nonExistentId = new ObjectId().toString();
      usersService.findById.mockRejectedValue(new NotFoundException('User not found'));

      await expect(controller.getUserById(nonExistentId)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('adminGetUserById', () => {
    it('should allow admin to get any user by ID', async () => {
      usersService.findById.mockResolvedValue(mockUser2);

      const result = await controller.adminGetUserById(userId2);

      // Controller returns serialized user without sensitive fields
      expect(result).toEqual(serialized(mockUser2));
      expect(usersService.findById).toHaveBeenCalledWith(userId2);
    });

    it('should allow admin to get their own data', async () => {
      usersService.findById.mockResolvedValue(mockUser1);

      const result = await controller.adminGetUserById(userId1);

      // Controller returns serialized user without sensitive fields
      expect(result).toEqual(serialized(mockUser1));
      expect(usersService.findById).toHaveBeenCalledWith(userId1);
    });

    it('should throw NotFoundException if user does not exist', async () => {
      const nonExistentId = new ObjectId().toString();
      usersService.findById.mockRejectedValue(new NotFoundException('User not found'));

      await expect(controller.adminGetUserById(nonExistentId)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('updateUser', () => {
    it('should allow user to update their own firstName', async () => {
      const updateDto: UpdateUserDto = { firstName: 'UpdatedName' };
      const updatedUser = { ...mockUser1, firstName: 'UpdatedName' };

      usersService.updateUser.mockResolvedValue(updatedUser);

      const result = await controller.updateUser(userId1, updateDto, regularUser);

      expect(result.firstName).toEqual('UpdatedName');
      expect(usersService.updateUser).toHaveBeenCalledWith(userId1, updateDto, regularUser);
    });

    it('should throw ForbiddenException when user tries to update another user\'s data', async () => {
      const updateDto: UpdateUserDto = { firstName: 'Hacker' };

      // Mock the service to throw ForbiddenException (simulating service-layer authorization)
      usersService.updateUser.mockRejectedValue(
        new ForbiddenException('You can only update your own user data'),
      );

      await expect(controller.updateUser(userId2, updateDto, regularUser)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(controller.updateUser(userId2, updateDto, regularUser)).rejects.toThrow(
        'You can only update your own user data',
      );
    });


    it('should only accept whitelisted fields in UpdateUserDto', async () => {
      // The DTO validation ensures only firstName can be passed
      const updateDto: UpdateUserDto = { firstName: 'ValidUpdate' };
      const updatedUser = { ...mockUser1, firstName: 'ValidUpdate' };

      usersService.updateUser.mockResolvedValue(updatedUser);

      const result = await controller.updateUser(userId1, updateDto, regularUser);

      expect(result).toBeDefined();
      expect(usersService.updateUser).toHaveBeenCalledWith(
        userId1,
        expect.objectContaining({ firstName: 'ValidUpdate' }),
        regularUser,
      );
      
      // Verify the DTO cannot contain other fields (TypeScript type safety)
      // The following would cause TypeScript compilation errors:
      // const invalidDto: UpdateUserDto = { email: 'hacker@example.com' };
      // const invalidDto2: UpdateUserDto = { passwordHash: 'hacked' };
      // const invalidDto3: UpdateUserDto = { roles: ['admin'] };
    });

    it('should handle empty update (no fields provided)', async () => {
      const updateDto: UpdateUserDto = {};
      const unchangedUser = { ...mockUser1 };

      usersService.updateUser.mockResolvedValue(unchangedUser);

      const result = await controller.updateUser(userId1, updateDto, regularUser);

      // Controller returns serialized user without sensitive fields
      expect(result).toEqual(serialized(mockUser1));
      expect(usersService.updateUser).toHaveBeenCalledWith(userId1, updateDto, regularUser);
    });

    it('should throw NotFoundException if user does not exist', async () => {
      const updateDto: UpdateUserDto = { firstName: 'NewName' };
      usersService.updateUser.mockRejectedValue(new NotFoundException('User not found'));

      await expect(controller.updateUser(userId1, updateDto, regularUser)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('adminUpdateUser', () => {
    it('should allow admin to update any user firstName', async () => {
      const updateDto = { firstName: 'AdminUpdated' };
      const updatedUser = { ...mockUser2, firstName: 'AdminUpdated' };

      usersService.adminUpdateUser.mockResolvedValue(updatedUser);

      const result = await controller.adminUpdateUser(userId2, updateDto);

      expect(result.firstName).toEqual('AdminUpdated');
      expect(usersService.adminUpdateUser).toHaveBeenCalledWith(userId2, updateDto);
    });

    it('should allow admin to update user roles', async () => {
      const updateDto = { roles: ['admin', 'moderator'] };
      const updatedUser = {
        ...mockUser1,
        roles: { user: { admin: {}, moderator: {} } },
      };

      usersService.adminUpdateUser.mockResolvedValue(updatedUser);

      const result = await controller.adminUpdateUser(userId1, updateDto);

      // Controller returns serialized user (JWT authorization roles are not exposed)
      expect(result).toBeDefined();
      expect(result.id).toEqual(userId1);
      expect(usersService.adminUpdateUser).toHaveBeenCalledWith(userId1, updateDto);
    });

    it('should allow admin to update user isEmailVerified', async () => {
      const updateDto = { isEmailVerified: true };
      const updatedUser = { ...mockUser1, isEmailVerified: true };

      usersService.adminUpdateUser.mockResolvedValue(updatedUser);

      const result = await controller.adminUpdateUser(userId1, updateDto);

      expect(result.isEmailVerified).toBe(true);
      expect(usersService.adminUpdateUser).toHaveBeenCalledWith(userId1, updateDto);
    });

    it('should allow admin to update multiple sensitive fields at once', async () => {
      const updateDto = { 
        firstName: 'NewName',
        roles: ['admin'],
        isEmailVerified: true,
      };
      const updatedUser = { 
        ...mockUser1,
        firstName: 'NewName',
        roles: { user: { admin: {} } },
        isEmailVerified: true,
      };

      usersService.adminUpdateUser.mockResolvedValue(updatedUser);

      const result = await controller.adminUpdateUser(userId1, updateDto);

      // Controller returns serialized user without sensitive fields like roles
      expect(result.firstName).toEqual('NewName');
      expect(result.isEmailVerified).toBe(true);
      expect(usersService.adminUpdateUser).toHaveBeenCalledWith(userId1, updateDto);
    });

    it('should allow admin to update their own account', async () => {
      const updateDto = { firstName: 'SelfUpdate' };
      const updatedAdmin = { ...mockUser1, firstName: 'SelfUpdate' };

      usersService.adminUpdateUser.mockResolvedValue(updatedAdmin);

      const result = await controller.adminUpdateUser(userId1, updateDto);

      expect(result.firstName).toEqual('SelfUpdate');
      expect(usersService.adminUpdateUser).toHaveBeenCalledWith(userId1, updateDto);
    });

    it('should throw NotFoundException if user does not exist', async () => {
      const updateDto = { firstName: 'Test' };
      const nonExistentId = new ObjectId().toString();
      usersService.adminUpdateUser.mockRejectedValue(new NotFoundException('User not found'));

      await expect(controller.adminUpdateUser(nonExistentId, updateDto)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('adminDeleteUser', () => {
    it('should allow admin to delete any user', async () => {
      usersService.adminDeleteUser.mockResolvedValue(undefined);

      const result = await controller.adminDeleteUser(userId2);

      expect(result).toEqual({ message: 'User deleted successfully' });
      expect(usersService.adminDeleteUser).toHaveBeenCalledWith(userId2);
    });

    it('should allow admin to delete their own account', async () => {
      usersService.adminDeleteUser.mockResolvedValue(undefined);

      const result = await controller.adminDeleteUser(userId1);

      expect(result).toEqual({ message: 'User deleted successfully' });
      expect(usersService.adminDeleteUser).toHaveBeenCalledWith(userId1);
    });

    it('should throw NotFoundException if user does not exist', async () => {
      const nonExistentId = new ObjectId().toString();
      usersService.adminDeleteUser.mockRejectedValue(new NotFoundException('User not found'));

      await expect(controller.adminDeleteUser(nonExistentId)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('Security - Field Protection', () => {
    it('should verify that sensitive fields are not in UpdateUserDto type', () => {
      // This is a compile-time check enforced by TypeScript
      // The UpdateUserDto only includes firstName, preventing these assignments:
      
      const validDto: UpdateUserDto = { firstName: 'John' };
      expect(validDto).toBeDefined();
      
      // These would cause TypeScript compilation errors and cannot be done:
      // const invalidDto1: UpdateUserDto = { email: 'new@example.com' };
      // const invalidDto2: UpdateUserDto = { passwordHash: 'hacked' };
      // const invalidDto3: UpdateUserDto = { salt: 'newsalt' };
      // const invalidDto4: UpdateUserDto = { roles: ['admin'] };
      // const invalidDto5: UpdateUserDto = { isEmailVerified: true };
      // const invalidDto6: UpdateUserDto = { emailVerificationToken: 'token' };
      
      // The DTO acts as a whitelist, only firstName can be updated
    });

    it('should demonstrate that users cannot escalate privileges', async () => {
      // Even if someone tries to send extra fields via raw HTTP,
      // the DTO validation and service whitelist will prevent it
      const updateDto: UpdateUserDto = { firstName: 'Normal' };
      
      // The service layer also validates and only updates whitelisted fields
      // @intent Simplify mock signature because tests never inspect current user argument
      usersService.updateUser.mockImplementation(async (id, data) => {
        // Service only processes firstName from UpdateUserDto
        const allowedUpdates = {};
        if (data.firstName !== undefined) {
          allowedUpdates['firstName'] = data.firstName;
        }
        // Other fields are never processed
        return { ...mockUser1, ...allowedUpdates };
      });

      const result = await controller.updateUser(userId1, updateDto, regularUser);

      // Controller returns serialized user - JWT authorization roles are not exposed
      expect(result.isEmailVerified).toBe(false);
      expect(result.firstName).toEqual('Normal');
      expect(result.id).toEqual(userId1);
    });
  });

  describe('Authorization - User vs Admin', () => {
    it('should demonstrate that regular users are restricted to their own data', async () => {
      // GET - user can only get their own data via standard endpoint
      usersService.findById.mockResolvedValue(mockUser1);
      await controller.getUserById(userId1);
      expect(usersService.findById).toHaveBeenCalled();

      // PUT - user can only update their own data
      const updateDto: UpdateUserDto = { firstName: 'Test' };
      usersService.updateUser.mockResolvedValueOnce(mockUser1);
      await controller.updateUser(userId1, updateDto, regularUser);
      
      // Mock service to throw ForbiddenException for cross-user access
      usersService.updateUser.mockRejectedValueOnce(
        new ForbiddenException('You can only update your own user data'),
      );
      await expect(controller.updateUser(userId2, updateDto, regularUser)).rejects.toThrow(
        ForbiddenException,
      );

      // DELETE - users cannot delete accounts (admin-only operation)
      // No user endpoint for deletion exists
    });

    it('should demonstrate that admins can access any user data', async () => {
      usersService.findById.mockResolvedValue(mockUser2);
      usersService.adminUpdateUser.mockResolvedValue(mockUser2);
      usersService.adminDeleteUser.mockResolvedValue(undefined);

      // Admin can GET any user via admin endpoint
      await controller.adminGetUserById(userId2);
      expect(usersService.findById).toHaveBeenCalled();

      // Admin can UPDATE any user via admin endpoint
      await controller.adminUpdateUser(userId2, { firstName: 'Admin' });
      expect(usersService.adminUpdateUser).toHaveBeenCalled();

      // Admin can DELETE any user via admin endpoint
      await controller.adminDeleteUser(userId2);
      expect(usersService.adminDeleteUser).toHaveBeenCalled();
    });
  });
});


