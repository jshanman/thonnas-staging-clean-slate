import { Routes } from '@angular/router';
import { GuestGuard } from './guards/guest.guard';

/**
 * Auth Module Routes
 * 
 * Exported for lazy loading via loadChildren in app.routes.ts.
 * All routes protected by GuestGuard to redirect authenticated users.
 */
export const AUTH_ROUTES: Routes = [
  {
    path: '',
    canActivate: [GuestGuard],
    loadComponent: () => import('./features/login/ui/auth-layout.component').then(m => m.AuthLayoutComponent),
    children: [
      {
        path: '',
        redirectTo: 'login',
        pathMatch: 'full'
      },
      {
        path: 'login',
        loadComponent: () => import('./features/login/ui/login.component').then(m => m.LoginComponent)
      },
      {
        path: 'register',
        loadComponent: () => import('./features/register/ui/register.component').then(m => m.RegisterComponent)
      },
      {
        path: 'forgot-password',
        loadComponent: () => import('./features/forgot-password/ui/forgot-password.component').then(m => m.ForgotPasswordComponent)
      },
      {
        path: 'reset-password',
        loadComponent: () => import('./features/reset-password/ui/reset-password.component').then(m => m.ResetPasswordComponent)
      }
    ]
  }
];


