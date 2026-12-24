import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ReactiveFormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { LoginComponent, safeReturnUrl } from './login.component';
import { AuthService } from '../../../services/auth.service';
import type { AuthResponse } from '../model/login.types';
import { provideI18nTesting } from '../../../../../../common/i18n';

describe('LoginComponent', () => {
  let component: LoginComponent;
  let fixture: ComponentFixture<LoginComponent>;
  let authServiceSpy: jasmine.SpyObj<AuthService>;
  let routerSpy: jasmine.SpyObj<Router>;

  const mockAuthResponse: AuthResponse = {
    accessToken: 'mock.token',
    refreshToken: 'mock.refresh',
    expiresIn: 3600,
    user: {
      id: '123',
      email: 'test@example.com',
      isEmailVerified: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  };

  beforeEach(async () => {
    const authSpy = jasmine.createSpyObj('AuthService', ['login', 'isAuthenticated']);
    authSpy.isAuthenticated.and.returnValue(false); // Default: not authenticated

    await TestBed.configureTestingModule({
      imports: [LoginComponent, ReactiveFormsModule],
      providers: [
        ...provideI18nTesting(),
        provideRouter([]),
        { provide: AuthService, useValue: authSpy },
      ],
    }).compileComponents();

    authServiceSpy = TestBed.inject(AuthService) as jasmine.SpyObj<AuthService>;
    routerSpy = jasmine.createSpyObj('Router', ['navigate', 'navigateByUrl']);
    // Replace the actual router with our spy for navigation testing
    TestBed.inject(Router).navigate = routerSpy.navigate;
    TestBed.inject(Router).navigateByUrl = routerSpy.navigateByUrl;

    fixture = TestBed.createComponent(LoginComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  describe('component initialization', () => {
    it('should create', () => {
      expect(component).toBeTruthy();
    });

    it('should initialize form with empty values', () => {
      expect(component.loginForm.get('email')?.value).toBe('');
      expect(component.loginForm.get('password')?.value).toBe('');
    });

    it('should initialize with hidePassword true', () => {
      expect(component.hidePassword).toBe(true);
    });

    it('should initialize with isLoading false', () => {
      expect(component.isLoading).toBe(false);
    });
  });

  describe('form validation', () => {
    it('should mark form as invalid when empty', () => {
      expect(component.loginForm.valid).toBe(false);
    });

    it('should require email', () => {
      const email = component.loginForm.get('email');
      expect(email?.errors?.['required']).toBeTruthy();
    });

    it('should validate email format', () => {
      const email = component.loginForm.get('email');
      email?.setValue('invalid-email');
      expect(email?.errors?.['email']).toBeTruthy();
    });

    it('should accept valid email', () => {
      const email = component.loginForm.get('email');
      email?.setValue('test@example.com');
      expect(email?.errors).toBeNull();
    });

    it('should require password', () => {
      const password = component.loginForm.get('password');
      expect(password?.errors?.['required']).toBeTruthy();
    });

    it('should require password', () => {
      const password = component.loginForm.get('password');
      password?.setValue('');
      expect(password?.errors?.['required']).toBeTruthy();
    });

    it('should accept any non-empty password', () => {
      const password = component.loginForm.get('password');
      password?.setValue('123456');
      expect(password?.errors).toBeNull();
    });

    it('should mark form as valid with all required fields', () => {
      component.loginForm.patchValue({
        email: 'test@example.com',
        password: 'Password123!',
      });
      expect(component.loginForm.valid).toBe(true);
    });
  });

  describe('onSubmit', () => {
    it('should not submit when form is invalid', () => {
      component.onSubmit();

      expect(authServiceSpy.login).not.toHaveBeenCalled();
      expect(component.isLoading).toBe(false);
    });

    it('should mark all fields as touched when submitting invalid form', () => {
      component.onSubmit();

      expect(component.loginForm.get('email')?.touched).toBe(true);
      expect(component.loginForm.get('password')?.touched).toBe(true);
    });

    it('should call auth service when form is valid', () => {
      authServiceSpy.login.and.returnValue(of(mockAuthResponse));

      component.loginForm.patchValue({
        email: 'test@example.com',
        password: 'Password123!',
      });

      component.onSubmit();

      expect(authServiceSpy.login).toHaveBeenCalledWith({
        email: 'test@example.com',
        password: 'Password123!',
      });
    });

    it('should set loading state during submission', (done) => {
      authServiceSpy.login.and.returnValue(of(mockAuthResponse));

      component.loginForm.patchValue({
        email: 'test@example.com',
        password: 'Password123!',
      });

      // Check loading state immediately after calling onSubmit but before observable completes
      let loadingWasTrue = false;
      const originalIsLoading = component.isLoading;
      
      Object.defineProperty(component, 'isLoading', {
        get: function() { return this._isLoading; },
        set: function(value) {
          this._isLoading = value;
          if (value === true) loadingWasTrue = true;
        }
      });

      component.onSubmit();
      
      setTimeout(() => {
        expect(loadingWasTrue).toBe(true);
        done();
      }, 10);
    });

    it('should navigate to tm-user landing on successful login without returnUrl', () => {
      authServiceSpy.login.and.returnValue(of(mockAuthResponse));

      component.loginForm.patchValue({
        email: 'test@example.com',
        password: 'Password123!',
      });

      component.onSubmit();

      expect(routerSpy.navigate).toHaveBeenCalledWith(['/tm-user']);
    });

    it('should clear loading state on error', () => {
      authServiceSpy.login.and.returnValue(
        throwError(() => new Error('Login failed'))
      );

      component.loginForm.patchValue({
        email: 'test@example.com',
        password: 'WrongPassword',
      });

      component.onSubmit();

      expect(component.isLoading).toBe(false);
    });

    it('should clear loading state on completion', () => {
      authServiceSpy.login.and.returnValue(of(mockAuthResponse));

      component.loginForm.patchValue({
        email: 'test@example.com',
        password: 'Password123!',
      });

      component.onSubmit();

      fixture.detectChanges();
      expect(component.isLoading).toBe(false);
    });
  });

  describe('return URL after login', () => {
    function loginWithReturnUrl(returnUrl?: string): void {
      (component as any).route = { snapshot: { queryParams: returnUrl === undefined ? {} : { returnUrl } } };
      authServiceSpy.login.and.returnValue(of(mockAuthResponse));
      component.loginForm.patchValue({ email: 'test@example.com', password: 'Password123!' });
      component.onSubmit();
    }

    it('navigates to a same-origin return URL with its query intact', () => {
      const url = '/profile/projects/p1/checkout-return?plan=plan-1';
      loginWithReturnUrl(url);
      expect(routerSpy.navigateByUrl).toHaveBeenCalledOnceWith(url);
      expect(routerSpy.navigate).not.toHaveBeenCalled();
    });

    it('ignores an external URL', () => {
      loginWithReturnUrl('https://evil.example/phish');
      expect(routerSpy.navigateByUrl).toHaveBeenCalledOnceWith('/tm-user');
    });

    it('ignores a protocol-relative //evil URL', () => {
      loginWithReturnUrl('//evil.example');
      expect(routerSpy.navigateByUrl).toHaveBeenCalledOnceWith('/tm-user');
    });

    it('falls back when there is no return URL', () => {
      loginWithReturnUrl();
      expect(routerSpy.navigateByUrl).toHaveBeenCalledOnceWith('/tm-user');
    });

    it('safeReturnUrl rejects schemes, backslashes, control characters and non-strings', () => {
      expect(safeReturnUrl('javascript:alert(1)')).toBe('/');
      expect(safeReturnUrl('/\\evil.example')).toBe('/');
      expect(safeReturnUrl('/\t/evil.example')).toBe('/');
      expect(safeReturnUrl('/ok?x=1#y')).toBe('/ok?x=1#y');
      expect(safeReturnUrl(['/a'])).toBe('/');
      expect(safeReturnUrl(undefined, '/x')).toBe('/x');
    });
  });

  describe('edge cases', () => {
    it('should handle email with plus sign', () => {
      component.loginForm.patchValue({
        email: 'test+tag@example.com',
        password: 'Password123!',
      });

      expect(component.loginForm.valid).toBe(true);
    });

    it('should handle email with subdomain', () => {
      component.loginForm.patchValue({
        email: 'test@mail.example.com',
        password: 'Password123!',
      });

      expect(component.loginForm.valid).toBe(true);
    });

    it('should accept spaces in password', () => {
      const password = component.loginForm.get('password');
      password?.setValue('     ');
      // Login form allows spaces - validation happens on server
      expect(password?.errors).toBeNull();
    });
  });
});





