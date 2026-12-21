import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { Router } from '@angular/router';
import { AuthService } from '../services/auth.service';
import { createNotificationTestingProvider } from '../../testing/notification.testing';
import type { LoginRequest, AuthResponse } from '../features/login/model/login.types';
import type { RegisterRequest, RegisterResponse } from '../features/register/model/register.types';
import { environment } from '../../../../../environments/environment';

describe('AuthService', () => {
  let service: AuthService;
  let httpMock: HttpTestingController;
  let routerSpy: jasmine.SpyObj<Router>;
  let notificationServiceSpy: jasmine.SpyObj<any>;

  const mockRegisterResponse: RegisterResponse = {
    accessToken: 'mock.access.token',
    refreshToken: 'mock.refresh.token',
    expiresIn: 3600,
    user: {
      id: '123',
      email: 'test@example.com',
      firstName: 'Test',
      isEmailVerified: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  };

  const mockLoginResponse: AuthResponse = {
    accessToken: 'mock.access.token',
    refreshToken: 'mock.refresh.token',
    expiresIn: 3600,
    user: {
      id: '123',
      email: 'test@example.com',
      firstName: 'Test',
      isEmailVerified: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  };

  beforeEach(() => {
    routerSpy = jasmine.createSpyObj('Router', ['navigate']);
    const notificationTesting = createNotificationTestingProvider();
    notificationServiceSpy = notificationTesting.notificationService;

    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [
        AuthService,
        { provide: Router, useValue: routerSpy },
        notificationTesting.provider
      ]
    });

    service = TestBed.inject(AuthService);
    httpMock = TestBed.inject(HttpTestingController);

    // Clear localStorage before each test
    localStorage.clear();
  });

  afterEach(() => {
    httpMock.verify();
    localStorage.clear();
  });

  describe('Registration', () => {
    it('should register a new user', (done) => {
      const registerData: RegisterRequest = {
        email: 'test@example.com',
        password: 'Password123!',
        firstName: 'Test',
        confirmPassword: 'Password123!',
        termsAccepted: true
      };

      service.register(registerData).subscribe(response => {
        expect(response.user.email).toBe('test@example.com');
        expect(localStorage.getItem('auth_token')).toBe('mock.access.token');
        expect(notificationServiceSpy.showSuccess).toHaveBeenCalledWith('Registration successful!');
        done();
      });

      const req = httpMock.expectOne(`${environment.user.apiBaseUrl}/auth/register`);
      expect(req.request.method).toBe('POST');
      req.flush(mockRegisterResponse);
    });

    it('should handle registration errors', (done) => {
      const registerData: RegisterRequest = {
        email: 'test@example.com',
        password: 'Password123!',
        firstName: 'Test',
        confirmPassword: 'Password123!',
        termsAccepted: true
      };

      service.register(registerData).subscribe({
        next: () => fail('should have failed'),
        error: (error) => {
          expect(error.status).toBe(400);
          expect(notificationServiceSpy.showError).toHaveBeenCalled();
          done();
        }
      });

      const req = httpMock.expectOne(`${environment.user.apiBaseUrl}/auth/register`);
      req.flush({ error: { message: 'Registration failed' } }, { status: 400, statusText: 'Bad Request' });
    });
  });

  describe('Login', () => {
    it('should login a user', (done) => {
      const loginData: LoginRequest = {
        email: 'test@example.com',
        password: 'Password123!'
      };

      service.login(loginData).subscribe(response => {
        expect(response.user.email).toBe('test@example.com');
        expect(localStorage.getItem('auth_token')).toBe('mock.access.token');
        expect(notificationServiceSpy.showSuccess).toHaveBeenCalledWith('Login successful!');
        done();
      });

      const req = httpMock.expectOne(`${environment.user.apiBaseUrl}/auth/login`);
      expect(req.request.method).toBe('POST');
      req.flush(mockLoginResponse);
    });

    it('should handle login errors', (done) => {
      const loginData: LoginRequest = {
        email: 'test@example.com',
        password: 'wrongpassword'
      };

      service.login(loginData).subscribe({
        next: () => fail('should have failed'),
        error: (error) => {
          expect(error.status).toBe(401);
          expect(notificationServiceSpy.showError).toHaveBeenCalled();
          done();
        }
      });

      const req = httpMock.expectOne(`${environment.user.apiBaseUrl}/auth/login`);
      req.flush({ error: { message: 'Invalid credentials' } }, { status: 401, statusText: 'Unauthorized' });
    });
  });

  describe('Authentication State', () => {
    it('should return false for isAuthenticated when no token', () => {
      expect(service.isAuthenticated()).toBe(false);
    });

    it('should return true for isAuthenticated with valid token', () => {
      // Create a token with future expiry
      const futureExpiry = Math.floor(Date.now() / 1000) + 3600;
      const token = `header.${btoa(JSON.stringify({ exp: futureExpiry, sub: '123' }))}.signature`;
      localStorage.setItem('auth_token', token);
      
      expect(service.isAuthenticated()).toBe(true);
    });

    it('should return false for isAuthenticated with expired token', () => {
      // Create a token with past expiry
      const pastExpiry = Math.floor(Date.now() / 1000) - 3600;
      const token = `header.${btoa(JSON.stringify({ exp: pastExpiry, sub: '123' }))}.signature`;
      localStorage.setItem('auth_token', token);
      
      expect(service.isAuthenticated()).toBe(false);
    });
  });

  describe('Token Management', () => {
    it('should get token from localStorage', () => {
      localStorage.setItem('auth_token', 'test-token');
      expect(service.getToken()).toBe('test-token');
    });

    it('should return null when no token exists', () => {
      expect(service.getToken()).toBeNull();
    });
  });
});




