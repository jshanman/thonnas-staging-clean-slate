import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { ActivatedRouteSnapshot, RouterStateSnapshot } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { AuthGuard } from '../guards/auth.guard';
import { AuthService } from '../services/auth.service';
import type { User } from '../../entities/user/model/user.model';

describe('AuthGuard', () => {
  let guard: AuthGuard;
  let authServiceSpy: jasmine.SpyObj<AuthService>;
  let routerSpy: jasmine.SpyObj<Router>;
  let mockRoute: ActivatedRouteSnapshot;
  let mockState: RouterStateSnapshot;
  let currentUserSubject: BehaviorSubject<User | null>;
  let isUserLoadingSubject: BehaviorSubject<boolean>;

  const mockUser: User = {
    id: '123',
    email: 'test@example.com',
    firstName: 'Test',
    isEmailVerified: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  beforeEach(() => {
    currentUserSubject = new BehaviorSubject<User | null>(null);
    isUserLoadingSubject = new BehaviorSubject<boolean>(false);

    authServiceSpy = jasmine.createSpyObj('AuthService', ['isAuthenticated'], {
      currentUser$: currentUserSubject.asObservable(),
      isUserLoading$: isUserLoadingSubject.asObservable()
    });

    routerSpy = jasmine.createSpyObj('Router', ['navigate']);

    mockRoute = {} as ActivatedRouteSnapshot;
    mockState = {
      url: '/tm-user/profile'
    } as RouterStateSnapshot;

    TestBed.configureTestingModule({
      providers: [
        AuthGuard,
        { provide: AuthService, useValue: authServiceSpy },
        { provide: Router, useValue: routerSpy }
      ]
    });

    guard = TestBed.inject(AuthGuard);
  });

  it('should be created', () => {
    expect(guard).toBeTruthy();
  });

  describe('canActivate', () => {
    it('should return false and redirect to login when not authenticated', () => {
      authServiceSpy.isAuthenticated.and.returnValue(false);

      const result = guard.canActivate(mockRoute, mockState);

      expect(result).toBe(false);
      expect(routerSpy.navigate).toHaveBeenCalledWith(['/auth/login'], {
        queryParams: { returnUrl: '/tm-user/profile' }
      });
    });

    it('should return true when authenticated and user data is loaded', (done) => {
      authServiceSpy.isAuthenticated.and.returnValue(true);
      currentUserSubject.next(mockUser);
      isUserLoadingSubject.next(false);

      const result = guard.canActivate(mockRoute, mockState);
      if (typeof result === 'boolean') {
        fail('Expected Observable<boolean>');
      } else {
        result.subscribe(canActivate => {
          expect(canActivate).toBe(true);
          expect(routerSpy.navigate).not.toHaveBeenCalled();
          done();
        });
      }
    });

    it('should wait for user data to load before allowing access', (done) => {
      authServiceSpy.isAuthenticated.and.returnValue(true);
      isUserLoadingSubject.next(true);

      const result = guard.canActivate(mockRoute, mockState);
      if (typeof result === 'boolean') {
        fail('Expected Observable<boolean>');
      } else {
        result.subscribe(canActivate => {
          // Should wait until loading completes
          expect(canActivate).toBe(true);
          done();
        });

        // Simulate loading completion
        setTimeout(() => {
          currentUserSubject.next(mockUser);
          isUserLoadingSubject.next(false);
        }, 10);
      }
    });

    it('should redirect to login when authenticated but no user data', (done) => {
      authServiceSpy.isAuthenticated.and.returnValue(true);
      currentUserSubject.next(null);
      isUserLoadingSubject.next(false);

      const result = guard.canActivate(mockRoute, mockState);
      if (typeof result === 'boolean') {
        fail('Expected Observable<boolean>');
      } else {
        result.subscribe(canActivate => {
          expect(canActivate).toBe(false);
          expect(routerSpy.navigate).toHaveBeenCalledWith(['/auth/login'], {
            queryParams: { returnUrl: '/tm-user/profile' }
          });
          done();
        });
      }
    });
  });
});




