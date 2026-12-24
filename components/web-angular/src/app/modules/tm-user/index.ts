import './bootstrap/tm-user.bootstrap';
/**
 * Users Module - Hybrid FSD Structure
 * 
 * Provides user profile management and user-related operations.
 * 
 * Structure:
 * - entities/user/ - User entity with model and service
 */

// Entity: User
export { UserService } from './entities/user/api/user.service';
export type { User } from './entities/user/model/user.model';

// Note: For password changes, use AuthService.changePassword() directly
// UserService only handles user profile operations (non-auth)

// Routes
export { TM_USER_ALL_ROUTES, TM_USER_AUTH_ROUTES, TM_USER_ROUTES } from './tm-user.routes';

// Presentation Components
export { LandingComponent } from './pages/landing/landing.component';
export { ProfileComponent } from './pages/profile/profile.component';

// Example UI
export { TM_USER_CATALOG_ENTRY } from './example-ui/tm-user.example-ui';

// Auth sub-module re-exports
export {
  AuthService,
  AuthGuard,
  GuestGuard,
  authInterceptor,
  passwordMatchValidator,
  passwordDifferentValidator,
  passwordStrengthValidator,
  LoginComponent,
  RegisterComponent,
  ForgotPasswordComponent,
  ResetPasswordComponent,
  AuthLayoutComponent,
} from './auth';
export type {
  LoginRequest, LoginResponse, AuthResponse,
  RegisterRequest, RegisterResponse,
  ForgotPasswordRequest, ForgotPasswordResponse,
  ResetPasswordRequest, ResetPasswordResponse,
  LogoutRequest, LogoutResponse,
  RefreshTokenRequest, RefreshTokenResponse,
  UpdateProfileRequest,
  ChangePasswordRequest, ChangePasswordResponse,
} from './auth';



