import { Routes } from '@angular/router';

import { unsavedChangesGuard } from '../../common/guards/unsaved-changes.guard';
import { AuthGuard } from './auth';

export const TM_USER_AUTH_ROUTES: Routes = [
  {
    path: 'auth',
    loadChildren: () => import('./auth/auth.routes').then((m) => m.AUTH_ROUTES)
  }
];

export const TM_USER_ROUTES: Routes = [
  {
    path: 'tm-user',
    loadComponent: () => import('./pages/landing/landing.component').then((m) => m.LandingComponent),
    pathMatch: 'full'
  },
  {
    path: 'tm-user/profile',
    loadComponent: () => import('./pages/profile/profile.component').then((m) => m.ProfileComponent),
    canActivate: [AuthGuard],
    canDeactivate: [unsavedChangesGuard]
  },
  {
    path: 'profile',
    redirectTo: 'tm-user/profile',
    pathMatch: 'full'
  }
];

export const TM_USER_ALL_ROUTES: Routes = [
  ...TM_USER_AUTH_ROUTES,
  ...TM_USER_ROUTES
];

