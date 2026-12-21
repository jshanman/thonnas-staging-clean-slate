import { HttpInterceptorFn, HttpErrorResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { Observable, throwError } from 'rxjs';
import { catchError, switchMap } from 'rxjs/operators';
import { AuthService } from '../services/auth.service';

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const authService = inject(AuthService);
  const router = inject(Router);

  // Skip adding auth header for auth endpoints (login, register, refresh)
  const isAuthEndpoint = req.url.includes('/auth/login') || 
                        req.url.includes('/auth/register') ||
                        req.url.includes('/auth/refresh');

  // Add authentication header for non-auth endpoints
  if (!isAuthEndpoint) {
    const token = authService.getToken();
    if (token) {
      req = req.clone({
        setHeaders: {
          Authorization: `Bearer ${token}`
        }
      });
    }
  }

  return next(req).pipe(
    catchError((error: HttpErrorResponse) => {
      // Handle 401 errors (unauthorized - token expired) for non-auth endpoints
      if (error.status === 401 && !isAuthEndpoint) {
        // Token expired, try to refresh
        return authService.refreshToken().pipe(
          switchMap(() => {
            const newToken = authService.getToken();
            const authReq = req.clone({
              setHeaders: {
                Authorization: `Bearer ${newToken}`
              }
            });
            return next(authReq);
          }),
          catchError((refreshError) => {
            // Refresh failed - logout is called in refreshToken method
            // which redirects to login, so no need to navigate here
            return throwError(() => error);
          })
        );
      }
      return throwError(() => error);
    })
  );
};



