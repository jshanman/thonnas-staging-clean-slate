// @intent Barrel export for cross-module access to tm-user components
export { UsersModule } from './users.module';
export { UsersService } from './users.service';
export { AuthService } from './auth/auth.service';
export { JwtAuthGuard } from './auth/guards/jwt-auth.guard';
export { OptionalJwtAuthGuard } from './auth/guards/optional-jwt-auth.guard';
export { Roles, ROLES_KEY } from './auth/decorators/roles.decorator';
export { RolesGuard } from './guards/roles.guard';
export { CurrentUser, type CurrentUserPayload } from './auth/decorators/current-user.decorator';
export { OwnerGuard } from './guards/owner.guard';
export { jwtRolesFromNamespaced } from './jwt-roles';
export {
  isCredentialManaged,
  assertNotCredentialManaged,
  CredentialManagedError,
  type CredentialManagedSubject,
} from './credential-managed';
export { LoginThrottledException } from './auth/login-throttle.service';

