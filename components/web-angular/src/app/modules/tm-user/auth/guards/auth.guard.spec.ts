import { fakeAsync, TestBed, tick } from '@angular/core/testing';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot } from '@angular/router';
import { BehaviorSubject, Observable } from 'rxjs';
import { AuthGuard } from './auth.guard';
import { AuthService } from '../services/auth.service';

describe('AuthGuard', () => {
  let guard: AuthGuard;
  let router: jasmine.SpyObj<Router>;
  let user$: BehaviorSubject<unknown>;
  let loading$: BehaviorSubject<boolean>;
  let authenticated: boolean;

  const state = { url: '/profile/projects/p1/checkout-return?plan=plan-1' } as RouterStateSnapshot;
  const run = () => guard.canActivate({} as ActivatedRouteSnapshot, state);

  beforeEach(() => {
    authenticated = true;
    user$ = new BehaviorSubject<unknown>(null);
    loading$ = new BehaviorSubject<boolean>(false);
    router = jasmine.createSpyObj('Router', ['navigate']);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: AuthService,
          useValue: { isAuthenticated: () => authenticated, currentUser$: user$.asObservable(), isUserLoading$: loading$.asObservable() },
        },
        { provide: Router, useValue: router },
      ],
    });
    guard = TestBed.inject(AuthGuard);
  });

  it('sends a signed-out visitor to login with the full requested URL as returnUrl', () => {
    authenticated = false;
    expect(run()).toBe(false);
    expect(router.navigate).toHaveBeenCalledWith(['/auth/login'], { queryParams: { returnUrl: state.url } });
  });

  it('allows a loaded user', fakeAsync(() => {
    user$.next({ id: 'u1' });
    let result: boolean | undefined;
    (run() as Observable<boolean>).subscribe((r) => (result = r));
    tick(0);
    expect(result).toBe(true);
    expect(router.navigate).not.toHaveBeenCalled();
  }));

  it('hard load: waits for the profile fetch that starts just after the guard is created', fakeAsync(() => {
    let result: boolean | undefined;
    (run() as Observable<boolean>).subscribe((r) => (result = r));
    // AuthService begins loading in a microtask, after the guard has already subscribed.
    loading$.next(true);
    tick(0);
    expect(result).toBeUndefined();
    user$.next({ id: 'u1' });
    loading$.next(false);
    tick(0);
    expect(result).toBe(true);
    expect(router.navigate).not.toHaveBeenCalled();
  }));

  it('redirects to login with returnUrl when the token is valid but no user could be loaded', fakeAsync(() => {
    let result: boolean | undefined;
    (run() as Observable<boolean>).subscribe((r) => (result = r));
    tick(0);
    expect(result).toBe(false);
    expect(router.navigate).toHaveBeenCalledWith(['/auth/login'], { queryParams: { returnUrl: state.url } });
  }));
});

