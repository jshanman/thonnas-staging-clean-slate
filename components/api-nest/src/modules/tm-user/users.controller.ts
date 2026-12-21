// @intent Remove unused ForbiddenException import to satisfy lint rules
import { Controller, Get, Put, Delete, Param, Body, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { UsersService } from './users.service';
import { User } from './user.entity';
import { JwtAuthGuard } from './auth/guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { OwnerGuard } from './guards/owner.guard';
import { Roles } from './auth/decorators/roles.decorator';
import { CurrentUser, CurrentUserPayload } from './auth/decorators/current-user.decorator';
import { UpdateUserDto } from './dto/update-user.dto';
import { AdminUpdateUserDto } from './dto/admin-update-user.dto';

@ApiTags('Users')
@Controller('api/v1/users')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  /**
   * Serialize user entity for API responses
   * Converts _id to id. `roles` is the namespaced bag; JWT roles are its inner keys.
   */
  private serializeUser(user: User): any {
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

  @Get(':id')
  @UseGuards(OwnerGuard)
  @ApiOperation({ summary: 'Get own user profile' })
  @ApiResponse({ status: 200, description: 'User retrieved successfully' })
  @ApiResponse({ status: 404, description: 'User not found' })
  @ApiResponse({ status: 403, description: 'Forbidden - can only access own user data' })
  async getUserById(@Param('id') id: string) {
    const user = await this.usersService.findById(id);
    return this.serializeUser(user);
  }

  @Get('admin/:id')
  @UseGuards(RolesGuard)
  @Roles('admin')
  @ApiOperation({ summary: 'Admin: Get any user by ID' })
  @ApiResponse({ status: 200, description: 'User retrieved successfully by admin' })
  @ApiResponse({ status: 404, description: 'User not found' })
  @ApiResponse({ status: 403, description: 'Forbidden - admin role required' })
  async adminGetUserById(@Param('id') id: string) {
    const user = await this.usersService.findById(id);
    return this.serializeUser(user);
  }

  @Put(':id')
  @UseGuards(OwnerGuard)
  @ApiOperation({ summary: 'Update own user profile' })
  @ApiResponse({ status: 200, description: 'User updated successfully' })
  @ApiResponse({ status: 404, description: 'User not found' })
  @ApiResponse({ status: 403, description: 'Forbidden - can only update own user data' })
  async updateUser(
    @Param('id') id: string,
    @Body() updateData: UpdateUserDto,
    @CurrentUser() currentUser: CurrentUserPayload,
  ) {
    const user = await this.usersService.updateUser(id, updateData, currentUser);
    return this.serializeUser(user);
  }

  @Put('admin/:id')
  @UseGuards(RolesGuard)
  @Roles('admin')
  @ApiOperation({ summary: 'Admin: Update any user (including sensitive fields)' })
  @ApiResponse({ status: 200, description: 'User updated successfully by admin' })
  @ApiResponse({ status: 404, description: 'User not found' })
  @ApiResponse({ status: 403, description: 'Forbidden - admin role required' })
  async adminUpdateUser(
    @Param('id') id: string,
    @Body() updateData: AdminUpdateUserDto,
  ) {
    const user = await this.usersService.adminUpdateUser(id, updateData);
    return this.serializeUser(user);
  }

  @Delete('admin/:id')
  @UseGuards(RolesGuard)
  @Roles('admin')
  @ApiOperation({
    summary: 'Admin: Delete any user (soft delete)',
    description:
      'Removes every personal value from the user record, keeps the id and sets deletedAt, then publishes user.deleted with { userId, deletedAt }. Deleting an already deleted user succeeds and changes nothing. A token issued before the delete works until it expires.',
  })
  @ApiResponse({ status: 200, description: 'User soft-deleted by admin (or already deleted)' })
  @ApiResponse({ status: 404, description: 'User not found' })
  @ApiResponse({ status: 403, description: 'Forbidden - admin role required' })
  async adminDeleteUser(@Param('id') id: string) {
    await this.usersService.adminDeleteUser(id);
    return { message: 'User deleted successfully' };
  }
}





