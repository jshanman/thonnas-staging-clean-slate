import { RouteRegistryService } from '../../common/services';

// @intent Register shell-owned launcher routes through the route registry.
export function registerExampleUiLauncherRoutes(): void {
  RouteRegistryService.getInstance().registerRoutes({
    moduleId: 'launcher',
    priority: RouteRegistryService.SHELL_PRIORITY,
    routes: [
      {
        path: '',
        loadComponent: () => import('./example-ui-launcher.component')
          .then((m) => m.ExampleUiLauncherComponent),
        pathMatch: 'full'
      }
    ]
  });

  RouteRegistryService.getInstance().registerRoutes({
    moduleId: 'catch-all',
    priority: RouteRegistryService.CATCH_ALL_PRIORITY,
    routes: [
      {
        path: '**',
        redirectTo: '/'
      }
    ]
  });
}

registerExampleUiLauncherRoutes();

