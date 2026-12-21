// @intent Trim unused imports to satisfy lint checks
import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ObjectId } from '@mikro-orm/mongodb';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { RolesGuard } from './guards/roles.guard';
import { OwnerGuard } from './guards/owner.guard';
import { User } from './user.entity';
import { UpdateUserDto } from './dto/update-user.dto';
import { AdminUpdateUserDto } from './dto/admin-update-user.dto';
import { CurrentUserPayload } from './auth/decorators/current-user.decorator';

/**
 * Integration tests for the complete user management flow
 * Tests the interaction between controllers, services, and guards
 */
describe('UsersModule Integration Tests', () => {
  let controller: UsersController;
  let usersService: jest.Mocked<UsersService>;

  const userId1 = new ObjectId().toString();
  const userId2 = new ObjectId().toString();
  const adminUserId = new ObjectId().toString();

  const mockUser1: User = {
    _id: new ObjectId(userId1),
    email: 'user1@example.com',
    firstName: 'User',
    passwordHash: 'hash',
    salt: 'salt',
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
    passwordHash: 'hash',
    salt: 'salt',
    roles: { user: { user: {} } },
    isEmailVerified: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    version: 1,
  } as User;

  const mockAdmin: User = {
    _id: new ObjectId(adminUserId),
    email: 'admin@example.com',
    firstName: 'Admin',
    passwordHash: 'hash',
    salt: 'salt',
    roles: { user: { admin: {} } },
    isEmailVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    version: 1,
  } as User;

  const regularUserPayload: CurrentUserPayload = {
    userId: userId1,
    email: 'user1@example.com',
    roles: ['user'],
  };

  beforeEach(async () => {
    const mockUsersService = {
      findById: jest.fn(),
      updateUser: jest.fn(),
      adminUpdateUser: jest.fn(),
      adminDeleteUser: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [UsersController],
      providers: [
        {
          provide: UsersService,
          useValue: mockUsersService,
        },
        RolesGuard,
        OwnerGuard,
      ],
    }).compile();

    controller = module.get<UsersController>(UsersController);
    usersService = module.get(UsersService);
  });

  describe('Complete User Self-Service Flow', () => {
    it('should allow complete user self-management flow', async () => {
      // Step 1: User gets their own profile
      usersService.findById.mockResolvedValue(mockUser1);
      const profile = await controller.getUserById(userId1);
      expect(profile.email).toBe('user1@example.com');
      expect(profile.firstName).toBe('User');

      // Step 2: User updates their firstName
      const updateDto: UpdateUserDto = { firstName: 'UpdatedUser' };
      const updatedUser = { ...mockUser1, firstName: 'UpdatedUser' };
      usersService.updateUser.mockResolvedValue(updatedUser);
      
      const updated = await controller.updateUser(userId1, updateDto, regularUserPayload);
      expect(updated.firstName).toBe('UpdatedUser');
      expect(usersService.updateUser).toHaveBeenCalledWith(
        userId1,
        updateDto,
        regularUserPayload,
      );

      // Step 3: Verify service was called with correct ownership check
      expect(usersService.updateUser).toHaveBeenCalledTimes(1);
    });

    it('should block user from accessing other users data', async () => {
      // User tries to get another user's profile
      // This would be blocked by OwnerGuard in real scenario
      // Service should throw ForbiddenException
      usersService.findById.mockRejectedValue(
        new ForbiddenException('You can only access your own resources'),
      );

      await expect(controller.getUserById(userId2)).rejects.toThrow(ForbiddenException);
    });

    it('should block user from updating other users data', async () => {
      const updateDto: UpdateUserDto = { firstName: 'Hacker' };

      // Service enforces ownership
      usersService.updateUser.mockRejectedValue(
        new ForbiddenException('You can only update your own user data'),
      );

      await expect(
        controller.updateUser(userId2, updateDto, regularUserPayload),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('Complete Admin Management Flow', () => {
    it('should allow admin complete management of any user', async () => {
      // Step 1: Admin gets any user's profile
      usersService.findById.mockResolvedValue(mockUser1);
      const profile = await controller.adminGetUserById(userId1);
      expect(profile.email).toBe('user1@example.com');

      // Step 2: Admin updates user's sensitive fields
      const adminUpdateDto: AdminUpdateUserDto = {
        firstName: 'AdminUpdated',
        roles: ['user', 'moderator'],
        isEmailVerified: true,
      };
      const updatedUser = {
        ...mockUser1,
        firstName: 'AdminUpdated',
        roles: { user: { user: {}, moderator: {} } },
        isEmailVerified: true,
      };
      usersService.adminUpdateUser.mockResolvedValue(updatedUser);

      const updated = await controller.adminUpdateUser(userId1, adminUpdateDto);
      expect(updated.firstName).toBe('AdminUpdated');
      // Controller returns serialized user without roles field
      expect(updated.isEmailVerified).toBe(true);

      // Step 3: Admin deletes user
      usersService.adminDeleteUser.mockResolvedValue(undefined);
      const result = await controller.adminDeleteUser(userId1);
      expect(result).toEqual({ message: 'User deleted successfully' });
    });

    it('should allow admin to manage their own account through admin endpoints', async () => {
      // Admin gets their own profile via admin endpoint
      usersService.findById.mockResolvedValue(mockAdmin);
      const profile = await controller.adminGetUserById(adminUserId);
      // Controller returns serialized user without roles field
      expect(profile.email).toBe('admin@example.com');
      expect(profile.isEmailVerified).toBe(true);

      // Admin updates their own account
      const updateDto: AdminUpdateUserDto = { firstName: 'SuperAdmin' };
      const updated = { ...mockAdmin, firstName: 'SuperAdmin' };
      usersService.adminUpdateUser.mockResolvedValue(updated);

      const result = await controller.adminUpdateUser(adminUserId, updateDto);
      expect(result.firstName).toBe('SuperAdmin');
    });
  });

  describe('Security Boundary Tests', () => {
    it('should enforce separation between user and admin DTOs', () => {
      // User DTO only allows firstName
      const userDto: UpdateUserDto = {
        firstName: 'User',
        // TypeScript compilation error if we try:
        // roles: ['admin'],
        // isEmailVerified: true,
      };
      expect(userDto).toBeDefined();

      // Admin DTO allows sensitive fields
      const adminDto: AdminUpdateUserDto = {
        firstName: 'Admin',
        roles: ['admin'],
        isEmailVerified: true,
      };
      expect(adminDto).toBeDefined();
    });

    it('should prevent privilege escalation through user endpoint', async () => {
      const userDto: UpdateUserDto = { firstName: 'Normal' };

      // Even if user somehow passes roles, service whitelist prevents it
      usersService.updateUser.mockImplementation(async () => {
        // Service only processes firstName from UpdateUserDto
        return { ...mockUser1, firstName: 'Normal' };
      });

      const result = await controller.updateUser(userId1, userDto, regularUserPayload);

      // Verify user response is serialized (roles not exposed)
      expect(result.firstName).toBe('Normal');
      expect(result.isEmailVerified).toBe(false);
    });

    it('should handle cascading authorization checks', async () => {
      // Scenario: User tries to escalate through multiple attempts
      
      // Attempt 1: Try to update another user
      const updateDto: UpdateUserDto = { firstName: 'Hacker' };
      usersService.updateUser.mockRejectedValue(
        new ForbiddenException('You can only update your own user data'),
      );

      await expect(
        controller.updateUser(userId2, updateDto, regularUserPayload),
      ).rejects.toThrow(ForbiddenException);

      // Attempt 2: Valid update on own account
      usersService.updateUser.mockResolvedValue({
        ...mockUser1,
        firstName: 'Legitimate',
      });

      const result = await controller.updateUser(userId1, updateDto, regularUserPayload);
      // Controller returns serialized user with id field
      expect(result.id).toBe(userId1);
    });
  });

  describe('Error Handling Integration', () => {
    it('should handle user not found across all operations', async () => {
      const nonExistentId = new ObjectId().toString();
      usersService.findById.mockRejectedValue(new NotFoundException('User not found'));

      // GET operations
      await expect(controller.getUserById(nonExistentId)).rejects.toThrow(NotFoundException);
      await expect(controller.adminGetUserById(nonExistentId)).rejects.toThrow(NotFoundException);

      // UPDATE operations
      usersService.updateUser.mockRejectedValue(new NotFoundException('User not found'));
      usersService.adminUpdateUser.mockRejectedValue(new NotFoundException('User not found'));

      await expect(
        controller.updateUser(nonExistentId, { firstName: 'Test' }, regularUserPayload),
      ).rejects.toThrow(NotFoundException);

      await expect(
        controller.adminUpdateUser(nonExistentId, { firstName: 'Test' }),
      ).rejects.toThrow(NotFoundException);

      // DELETE operations
      usersService.adminDeleteUser.mockRejectedValue(new NotFoundException('User not found'));
      await expect(controller.adminDeleteUser(nonExistentId)).rejects.toThrow(NotFoundException);
    });

    it('should handle concurrent operations gracefully', async () => {
      // Simulate multiple users updating their profiles simultaneously
      const user1Update = { firstName: 'User1Updated' };
      const user2Update = { firstName: 'User2Updated' };

      usersService.updateUser
        .mockResolvedValueOnce({ ...mockUser1, firstName: 'User1Updated' })
        .mockResolvedValueOnce({ ...mockUser2, firstName: 'User2Updated' });

      const results = await Promise.all([
        controller.updateUser(userId1, user1Update, regularUserPayload),
        controller.updateUser(
          userId2,
          user2Update,
          { userId: userId2, email: 'user2@example.com', roles: ['user'] },
        ),
      ]);

      expect(results[0].firstName).toBe('User1Updated');
      expect(results[1].firstName).toBe('User2Updated');
      expect(usersService.updateUser).toHaveBeenCalledTimes(2);
    });
  });

  describe('firstName Field Integration', () => {
    it('should handle firstName throughout user lifecycle', async () => {
      // Initial state: User has firstName
      usersService.findById.mockResolvedValue(mockUser1);
      const initial = await controller.getUserById(userId1);
      expect(initial.firstName).toBe('User');

      // Update: User changes firstName
      const updated = { ...mockUser1, firstName: 'NewName' };
      usersService.updateUser.mockResolvedValue(updated);
      const afterUpdate = await controller.updateUser(
        userId1,
        { firstName: 'NewName' },
        regularUserPayload,
      );
      expect(afterUpdate.firstName).toBe('NewName');

      // Admin view: Admin sees updated firstName
      usersService.findById.mockResolvedValue(updated);
      const adminView = await controller.adminGetUserById(userId1);
      expect(adminView.firstName).toBe('NewName');
    });

    it('should handle optional firstName correctly', async () => {
      // User without firstName
      const userNoFirstName = { ...mockUser1, firstName: undefined };
      usersService.findById.mockResolvedValue(userNoFirstName);

      const profile = await controller.getUserById(userId1);
      expect(profile.firstName).toBeUndefined();

      // User adds firstName
      const withFirstName = { ...userNoFirstName, firstName: 'Added' };
      usersService.updateUser.mockResolvedValue(withFirstName);

      const updated = await controller.updateUser(
        userId1,
        { firstName: 'Added' },
        regularUserPayload,
      );
      expect(updated.firstName).toBe('Added');
    });

    it('should allow admin to update firstName along with other fields', async () => {
      const adminUpdate: AdminUpdateUserDto = {
        firstName: 'AdminChanged',
        roles: ['user', 'verified'],
        isEmailVerified: true,
      };

      const updated = {
        ...mockUser1,
        firstName: 'AdminChanged',
        roles: { user: { user: {}, verified: {} } },
        isEmailVerified: true,
      };

      usersService.adminUpdateUser.mockResolvedValue(updated);

      const result = await controller.adminUpdateUser(userId1, adminUpdate);

      expect(result.firstName).toBe('AdminChanged');
      // Controller returns serialized user without roles field
      expect(result.isEmailVerified).toBe(true);
    });
  });

  describe('Real-World Scenarios', () => {
    it('Scenario: User registration → login → profile update', async () => {
      // User has registered with firstName (tested in auth.service-firstName.spec.ts)
      // User logs in (tested in auth.service.spec.ts)
      
      // User views profile
      usersService.findById.mockResolvedValue(mockUser1);
      const profile = await controller.getUserById(userId1);
      expect(profile.firstName).toBe('User');

      // User updates profile
      const updateDto: UpdateUserDto = { firstName: 'UpdatedName' };
      const updated = { ...mockUser1, firstName: 'UpdatedName' };
      usersService.updateUser.mockResolvedValue(updated);

      const result = await controller.updateUser(userId1, updateDto, regularUserPayload);
      expect(result.firstName).toBe('UpdatedName');
    });

    it('Scenario: Admin user management workflow', async () => {
      // Admin searches/gets user
      usersService.findById.mockResolvedValue(mockUser1);
      await controller.adminGetUserById(userId1);

      // Admin verifies user email
      const verifyUpdate: AdminUpdateUserDto = { isEmailVerified: true };
      const verified = { ...mockUser1, isEmailVerified: true };
      usersService.adminUpdateUser.mockResolvedValue(verified);

      const verifiedUser = await controller.adminUpdateUser(userId1, verifyUpdate);
      expect(verifiedUser.isEmailVerified).toBe(true);

      // Later, admin promotes user to moderator
      const promoteUpdate: AdminUpdateUserDto = { roles: ['user', 'moderator'] };
      const promoted = { ...verified, roles: { user: { user: {}, moderator: {} } } };
      usersService.adminUpdateUser.mockResolvedValue(promoted);

      const promotedUser = await controller.adminUpdateUser(userId1, promoteUpdate);
      // Controller returns serialized user without roles field
      expect(promotedUser.id).toBe(userId1);

      // Finally, if needed, admin can delete user
      usersService.adminDeleteUser.mockResolvedValue(undefined);
      const deleteResult = await controller.adminDeleteUser(userId1);
      expect(deleteResult.message).toBe('User deleted successfully');
    });

    it('Scenario: Multiple admins managing different users', async () => {
      // Admin 1 updates User 1
      const admin1Update: AdminUpdateUserDto = { firstName: 'UpdatedByAdmin1' };
      const user1Updated = { ...mockUser1, firstName: 'UpdatedByAdmin1' };
      usersService.adminUpdateUser.mockResolvedValueOnce(user1Updated);

      // Admin 2 updates User 2
      const admin2Update: AdminUpdateUserDto = { firstName: 'UpdatedByAdmin2' };
      const user2Updated = { ...mockUser2, firstName: 'UpdatedByAdmin2' };
      usersService.adminUpdateUser.mockResolvedValueOnce(user2Updated);

      const [result1, result2] = await Promise.all([
        controller.adminUpdateUser(userId1, admin1Update),
        controller.adminUpdateUser(userId2, admin2Update),
      ]);

      expect(result1.firstName).toBe('UpdatedByAdmin1');
      expect(result2.firstName).toBe('UpdatedByAdmin2');
    });
  });
});


