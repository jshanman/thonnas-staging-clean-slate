import { Injectable } from '@angular/core';
import { CanActivate, ActivatedRouteSnapshot, RouterStateSnapshot, Router } from '@angular/router';
import { Observable, combineLatest } from 'rxjs';
import { map, take, filter } from 'rxjs/operators';
import { AuthService } from '../services/auth.service';

@Injectable({
  providedIn: 'root'
})
export class GuestGuard implements CanActivate {
  constructor(
    private authService: AuthService,
    private router: Router
  ) {}

  canActivate(route: ActivatedRouteSnapshot, state: RouterStateSnapshot): Observable<boolean> | boolean {
    // Quick token check first
    if (!this.authService.isAuthenticated()) {
      return true;
    }

    // User has token, wait for user data to be loaded before deciding
    return combineLatest([
      this.authService.currentUser$,
      this.authService.isUserLoading$
    ]).pipe(
      // Wait until loading is complete
      filter(([user, isLoading]) => !isLoading),
      // Take first emission after loading completes
      take(1),
      // Check if user is authenticated
      map(([user]) => {
        if (user) {
          // @intent Redirect authenticated guests to the tm-user landing page.
          this.router.navigate(['/tm-user']);
          return false;
        }
        // No user, allow access to guest route
        return true;
      })
    );
  }
}



