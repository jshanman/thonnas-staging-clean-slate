import { Injectable, CanActivate, ExecutionContext, ForbiddenException } from '@nestjs/common';

/**
 * Guard that verifies the authenticated user owns the resource they're trying to access/modify.
 * Compares the user ID from the JWT (request.user.userId) with the :id route parameter.
 * 
 * Usage:
 * @Put(':id')
 * @UseGuards(JwtAuthGuard, OwnerGuard)
 * async updateUser(@Param('id') id: string, @CurrentUser() user: CurrentUserPayload) { ... }
 */
@Injectable()
export class OwnerGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    const user = request.user;
    const resourceId = request.params.id;

    if (!user) {
      throw new ForbiddenException('Authentication required');
    }

    if (!resourceId) {
      throw new ForbiddenException('Resource ID not found in request');
    }

    // Check if the authenticated user is the owner of the resource
    if (user.userId !== resourceId) {
      throw new ForbiddenException('You can only access your own resources');
    }

    return true;
  }
}


