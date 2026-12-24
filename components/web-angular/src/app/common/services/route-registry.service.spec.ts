import { RouteRegistryService, collectModuleRoutes } from './route-registry.service';

describe('RouteRegistryService', () => {
  let service: RouteRegistryService;

  beforeEach(() => {
    service = new RouteRegistryService();
  });

  it('should order routes by module priority', () => {
    service.registerRoutes({
      moduleId: 'mod-b',
      priority: 50,
      routes: [{ path: 'b', children: [] }],
    });
    service.registerRoutes({
      moduleId: 'mod-a',
      priority: 10,
      routes: [{ path: 'a', children: [] }],
    });

    expect(service.getRoutes().map((route) => route.path)).toEqual(['a', 'b']);
  });

  it('should append default root route when no module registered root', () => {
    service.registerRoutes({
      moduleId: 'mod-a',
      routes: [{ path: 'a', children: [] }],
    });

    const routes = service.getRoutes({
      defaultRoutes: [{ path: '', children: [] }],
    });

    expect(routes.map((route) => route.path)).toEqual(['', 'a']);
  });

  it('should not append default root route when a module registered root', () => {
    service.registerRoutes({
      moduleId: 'mod-a',
      routes: [{ path: '', children: [] }],
    });

    const routes = service.getRoutes({
      defaultRoutes: [{ path: '', redirectTo: '/fallback' }],
    });

    expect(routes).toEqual([{ path: '', children: [] }]);
  });

  it('should append catch-all route when absent', () => {
    service.registerRoutes({
      moduleId: 'mod-a',
      routes: [{ path: 'a', children: [] }],
    });

    const routes = service.getRoutes({
      catchAllRoute: { path: '**', redirectTo: '/' },
    });

    expect(routes.map((route) => route.path)).toEqual(['a', '**']);
  });

  it('should expose shell-owned priority constants only', () => {
    expect(RouteRegistryService.SHELL_PRIORITY).toBe(1);
    expect(RouteRegistryService.CATCH_ALL_PRIORITY).toBe(999);
  });

  it('should collect routes through the singleton registry', () => {
    service.registerRoutes({
      moduleId: 'mod-a',
      routes: [{ path: 'a', children: [] }],
    });

    expect(collectModuleRoutes().map((route) => route.path)).toEqual(['a']);
  });
});

