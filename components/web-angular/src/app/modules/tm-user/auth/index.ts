/**
 * Auth sub-module barrel — re-exported through tm-user/index.ts
 *
 * Provides authentication, authorization, and session management.
 *
 * Structure:
 * - features/ - User authentication interactions (login, register, etc.)
 * - services/ - Auth services
 * - guards/ - Route guards
 * - interceptors/ - HTTP interceptors
 * - validators/ - Form validators
 * - model/ - Shared types
 */

// Ensure auth error handler initializer is included in build
import './error-handler.initializer';

// Services
export { AuthService } from './services/auth.service';

// Guards
export { AuthGuard } from './guards/auth.guard';
export { GuestGuard } from './guards/guest.guard';

// Interceptors
export { authInterceptor } from './interceptors/auth.interceptor';

// Validators
export {
  passwordMatchValidator,
  passwordDifferentValidator,
  passwordStrengthValidator
} from './validators/password.validators';

// Feature Components
export { LoginComponent } from './features/login/ui/login.component';
export { RegisterComponent } from './features/register/ui/register.component';
export { ForgotPasswordComponent } from './features/forgot-password/ui/forgot-password.component';
export { ResetPasswordComponent } from './features/reset-password/ui/reset-password.component';
export { AuthLayoutComponent } from './features/login/ui/auth-layout.component';

// Feature Types
export type { LoginRequest, LoginResponse, AuthResponse } from './features/login/model/login.types';
export type { RegisterRequest, RegisterResponse } from './features/register/model/register.types';
export type { ForgotPasswordRequest, ForgotPasswordResponse } from './features/forgot-password/model/forgot-password.types';
export type { ResetPasswordRequest, ResetPasswordResponse } from './features/reset-password/model/reset-password.types';

// Shared Types
export type {
  LogoutRequest,
  LogoutResponse,
  RefreshTokenRequest,
  RefreshTokenResponse,
  UpdateProfileRequest,
  ChangePasswordRequest,
  ChangePasswordResponse
} from './model/auth-shared.types';

