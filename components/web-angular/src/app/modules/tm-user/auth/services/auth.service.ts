import { Inject, Injectable, Injector } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { BehaviorSubject, Observable, throwError, of } from 'rxjs';
import { catchError, tap, finalize } from 'rxjs/operators';
import { environment } from '../../../../../environments/environment';
import {
  THONNAS_CONTRACTS_UI_NOTIFICATIONS_IMPL,
  type ThonnasUiNotifications
} from '../../../../common/thonnas/ui-notifications';
import { User } from '../../';
import type { LoginRequest, AuthResponse } from '../features/login/model/login.types';
import type { RegisterRequest, RegisterResponse } from '../features/register/model/register.types';
import type { ForgotPasswordRequest, ForgotPasswordResponse } from '../features/forgot-password/model/forgot-password.types';
import type { ResetPasswordRequest, ResetPasswordResponse } from '../features/reset-password/model/reset-password.types';
import type { 
  LogoutResponse,
  RefreshTokenResponse,
  UpdateProfileRequest,
  UpdateProfileResponse,
  ChangePasswordRequest,
  ChangePasswordResponse
} from '../model/auth-shared.types';

@Injectable({
  providedIn: 'root'
})
export class AuthService {
  private readonly API_BASE_URL = environment.user.apiBaseUrl;
  private readonly TOKEN_KEY = 'auth_token';
  private readonly REFRESH_TOKEN_KEY = 'refresh_token';

  private currentUserSubject = new BehaviorSubject<User | null>(null);
  public currentUser$ = this.currentUserSubject.asObservable();
  
  private isUserLoadingSubject = new BehaviorSubject<boolean>(false);
  public isUserLoading$ = this.isUserLoadingSubject.asObservable();
  
  private httpClient?: HttpClient;
  private initialized = false;

  constructor(
    private injector: Injector,
    private router: Router,
    @Inject(THONNAS_CONTRACTS_UI_NOTIFICATIONS_IMPL)
    private notifications: ThonnasUiNotifications
  ) {
    // Defer initialization to avoid circular dependency
    // Initialize after a microtask to allow DI to complete
    Promise.resolve().then(() => this.initializeAuthState());
  }

  // Lazy getter for HttpClient to break circular dependency
  private get http(): HttpClient {
    if (!this.httpClient) {
      this.httpClient = this.injector.get(HttpClient);
    }
    return this.httpClient;
  }

  private initializeAuthState(): void {
    // Prevent multiple initializations
    if (this.initialized) {
      return;
    }
    this.initialized = true;

    const token = this.getToken();
    if (!token) {
      this.isUserLoadingSubject.next(false);
      return;
    }

    try {
      const payload = this.decodeToken(token);
      const isExpired = payload.exp <= Date.now() / 1000;

      if (isExpired) {
        // Attempt refresh on startup if access token is expired but refresh token exists
        const refreshToken = this.getRefreshToken();
        if (refreshToken) {
          this.isUserLoadingSubject.next(true);
          this.refreshToken().subscribe({
            next: () => {
              const newToken = this.getToken();
              if (!newToken) {
                this.isUserLoadingSubject.next(false);
                return;
              }
              try {
                const newPayload = this.decodeToken(newToken);
                const userId = newPayload.sub || newPayload.userId || newPayload.id || newPayload._id;
                this.fetchUserProfile(userId).subscribe({
                  next: (user) => {
                    this.currentUserSubject.next(user);
                    this.isUserLoadingSubject.next(false);
                  },
                  error: (error) => {
                    console.error('Failed to fetch current user after refresh:', error);
                    this.isUserLoadingSubject.next(false);
                    if (error.status === 401 || error.status === 403) {
                      this.clearAuthData();
                      this.router.navigate(['/auth/login']);
                    }
                  }
                });
              } catch (e) {
                console.error('Error decoding refreshed token:', e);
                this.clearAuthData();
                this.isUserLoadingSubject.next(false);
                this.router.navigate(['/auth/login']);
              }
            },
            error: () => {
              // refreshToken() already clears auth and navigates on error
              this.isUserLoadingSubject.next(false);
            }
          });
          return;
        }

        // No refresh token available; clear auth
        this.clearAuthData();
        this.isUserLoadingSubject.next(false);
        return;
      }

      // Token is valid, fetch full user profile from API
      const userId = payload.sub || payload.userId || payload.id || payload._id;

      // Set loading state before fetching
      this.isUserLoadingSubject.next(true);

      this.fetchUserProfile(userId).subscribe({
        next: (user) => {
          this.currentUserSubject.next(user);
          this.isUserLoadingSubject.next(false);
        },
        error: (error) => {
          console.error('Failed to fetch current user:', error);
          this.isUserLoadingSubject.next(false);

          // Only clear auth on 401 (unauthorized)
          if (error.status === 401 || error.status === 403) {
            this.clearAuthData();
            this.router.navigate(['/auth/login']);
          }
          // For other errors (network issues, server down), don't clear auth
          // This keeps the user logged in during temporary issues
        }
      });
    } catch (error) {
      console.error('Error decoding token:', error);
      this.clearAuthData();
      this.isUserLoadingSubject.next(false);
    }
  }

  private fetchUserProfile(userId: string): Observable<User> {
    return this.http.get<User>(`${this.API_BASE_URL}/users/${userId}`);
  }

  register(userData: RegisterRequest): Observable<RegisterResponse> {
    this.isUserLoadingSubject.next(true);
    return this.http.post<RegisterResponse>(
      `${this.API_BASE_URL}/auth/register`,
      userData
    ).pipe(
      tap(response => {
        this.storeTokens(response);
        this.currentUserSubject.next(response.user);
        this.isUserLoadingSubject.next(false);
        this.notifications.showSuccess('Registration successful!');
      }),
      catchError(error => {
        this.isUserLoadingSubject.next(false);
        return this.handleError(error);
      })
    );
  }

  login(credentials: LoginRequest): Observable<AuthResponse> {
    this.isUserLoadingSubject.next(true);
    return this.http.post<AuthResponse>(
      `${this.API_BASE_URL}/auth/login`,
      credentials
    ).pipe(
      tap(response => {
        this.storeTokens(response);
        this.currentUserSubject.next(response.user);
        this.isUserLoadingSubject.next(false);
        this.notifications.showSuccess('Login successful!');
      }),
      catchError(error => {
        this.isUserLoadingSubject.next(false);
        return this.handleError(error);
      })
    );
  }

  logout(): Observable<LogoutResponse> {
    const refreshToken = this.getRefreshToken();
    
    return this.http.post<LogoutResponse>(
      `${this.API_BASE_URL}/auth/logout`,
      { refreshToken }
    ).pipe(
      tap(() => {
        // Clear authentication data regardless of server response
        this.clearAuthData();
      }),
      catchError(error => {
        // Clear auth data even on error (token might be invalid/expired)
        this.clearAuthData();
        return of({
          success: true,
          message: 'Logged out'
        } as LogoutResponse);
      }),
      finalize(() => {
        // Navigate to main page after logout
        this.notifications.showInfo('Logged out successfully');
        this.router.navigate(['/']);
      })
    );
  }

  refreshToken(): Observable<RefreshTokenResponse> {
    const refreshToken = this.getRefreshToken();
    if (!refreshToken) {
      return throwError(() => new Error('No refresh token available'));
    }

    return this.http.post<RefreshTokenResponse>(
      `${this.API_BASE_URL}/auth/refresh`,
      { refreshToken }
    ).pipe(
      tap(response => {
        this.storeTokens(response);
      }),
      catchError((error) => {
        // If refresh fails, clear auth data and redirect to login
        this.clearAuthData();
        this.router.navigate(['/auth/login']);
        return throwError(() => error);
      })
    );
  }

  forgotPassword(email: string, locale?: string): Observable<ForgotPasswordResponse> {
    return this.http.post<ForgotPasswordResponse>(
      `${this.API_BASE_URL}/auth/forgot-password`,
      { email, locale }
    ).pipe(
      catchError(this.handleError)
    );
  }

  resetPassword(data: ResetPasswordRequest): Observable<ResetPasswordResponse> {
    this.isUserLoadingSubject.next(true);
    return this.http.post<ResetPasswordResponse>(
      `${this.API_BASE_URL}/auth/reset-password`,
      data
    ).pipe(
      tap(response => {
        // Auto-login: Store tokens and set authentication state
        this.storeTokens(response);
        this.currentUserSubject.next(response.user);
        this.isUserLoadingSubject.next(false);
        this.notifications.showSuccess('Password reset successful! You are now logged in.');
      }),
      catchError(error => {
        this.isUserLoadingSubject.next(false);
        return this.handleError(error);
      })
    );
  }

  isAuthenticated(): boolean {
    const token = this.getToken();
    if (!token) return false;
    
    try {
      const payload = this.decodeToken(token);
      return payload.exp > Date.now() / 1000;
    } catch {
      return false;
    }
  }

  getCurrentUser(): User | null {
    return this.currentUserSubject.value;
  }

  getCurrentUserId(): string | null {
    const token = this.getToken();
    if (!token) return null;
    
    try {
      const payload = this.decodeToken(token);
      return payload.sub || payload.userId || payload.id || payload._id;
    } catch {
      return null;
    }
  }

  updateCurrentUser(user: User): void {
    this.currentUserSubject.next(user);
  }

  /**
   * Change user password
   * @param data Current password and new password
   * @returns Observable of change password response
   */
  changePassword(data: ChangePasswordRequest): Observable<ChangePasswordResponse> {
    return this.http.patch<ChangePasswordResponse>(`${this.API_BASE_URL}/auth/change-password`, data);
  }

  getToken(): string | null {
    return localStorage.getItem(this.TOKEN_KEY);
  }

  private getRefreshToken(): string | null {
    return localStorage.getItem(this.REFRESH_TOKEN_KEY);
  }

  private storeTokens(authResponse: AuthResponse | RegisterResponse | RefreshTokenResponse): void {
    localStorage.setItem(this.TOKEN_KEY, authResponse.accessToken);
    localStorage.setItem(this.REFRESH_TOKEN_KEY, authResponse.refreshToken);
  }

  private clearAuthData(): void {
    localStorage.removeItem(this.TOKEN_KEY);
    localStorage.removeItem(this.REFRESH_TOKEN_KEY);
    this.currentUserSubject.next(null);
    this.isUserLoadingSubject.next(false);
  }

  private decodeToken(token: string): any {
    try {
      const parts = token.split('.');
      if (parts.length !== 3) {
        throw new Error('Invalid token format');
      }
      const payload = parts[1];
      const decoded = atob(payload);
      return JSON.parse(decoded);
    } catch (error) {
      console.error('Error decoding token:', error);
      throw error;
    }
  }

  private handleError = (error: any): Observable<never> => {
    const errorMessage = error.error?.error?.message || 'An error occurred';
    this.notifications.showError(errorMessage);
    return throwError(() => error);
  };
}



