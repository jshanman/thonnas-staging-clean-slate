import { RouteRegistryService } from '../../common/services';
import { registerExampleUiLauncherRoutes } from './launcher-route.bootstrap';

describe('registerExampleUiLauncherRoutes', () => {
  beforeEach(() => {
    RouteRegistryService.resetForTests();
  });

  it('should register launcher and catch-all routes with shell priorities', () => {
    registerExampleUiLauncherRoutes();

    const status = RouteRegistryService.getInstance().getRegistrationStatus();

    expect(status.modules).toEqual(jasmine.arrayContaining([
      jasmine.objectContaining({ moduleId: 'launcher', priority: 1 }),
      jasmine.objectContaining({ moduleId: 'catch-all', priority: 999 })
    ]));
  });

  it('should collect the launcher route first and catch-all route last', () => {
    registerExampleUiLauncherRoutes();

    const routes = RouteRegistryService.getInstance().getRoutes();

    expect(routes[0].path).toBe('');
    expect(routes[routes.length - 1].path).toBe('**');
  });
});

