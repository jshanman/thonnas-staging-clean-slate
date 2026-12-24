import { Injectable } from '@angular/core';
import { CanActivate, ActivatedRouteSnapshot, RouterStateSnapshot, Router } from '@angular/router';
import { Observable, combineLatest } from 'rxjs';
import { map, take, filter, debounceTime } from 'rxjs/operators';
import { AuthService } from '../services/auth.service';

@Injectable({
  providedIn: 'root'
})
export class AuthGuard implements CanActivate {
  constructor(
    private authService: AuthService,
    private router: Router
  ) {}

  canActivate(route: ActivatedRouteSnapshot, state: RouterStateSnapshot): Observable<boolean> | boolean {
    // First check if authenticated via token
    if (!this.authService.isAuthenticated()) {
      this.router.navigate(['/auth/login'], {
        queryParams: { returnUrl: state.url }
      });
      return false;
    }

    // User is authenticated, wait for user data to be loaded
    return combineLatest([
      this.authService.currentUser$,
      this.authService.isUserLoading$
    ]).pipe(
      // @intent AuthService starts its profile fetch in a microtask after construction, so on a hard
      // load the first emission is a stale [null, notLoading]; settle one macrotask before reading it.
      debounceTime(0),
      // Wait until loading is complete
      filter(([user, isLoading]) => !isLoading),
      // Take first emission after loading completes
      take(1),
      // Check if we have a valid user
      map(([user, isLoading]) => {
        if (user) {
          return true;
        }
        
        // User is authenticated but no user data - redirect to login
        this.router.navigate(['/auth/login'], {
          queryParams: { returnUrl: state.url }
        });
        return false;
      })
    );
  }
}



