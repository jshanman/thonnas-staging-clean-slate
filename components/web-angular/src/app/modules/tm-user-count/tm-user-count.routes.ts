import { Routes } from '@angular/router';

// @intent Declare module-owned routes without shell references.
export const TM_USER_COUNT_ROUTES: Routes = [
  {
    path: 'tm-user-count',
    loadComponent: () => import('./example-ui/user-count-demo/user-count-demo.component')
      .then((m) => m.UserCountDemoComponent)
  }
];

