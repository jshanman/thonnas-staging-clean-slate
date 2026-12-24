import { TestBed } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';

import { ModuleHttpInterceptorRegistryService } from '../../../common/interceptors/module-http-interceptor-registry';
import { RouteRegistryService } from '../../../common/services';
import { ExampleUiCatalogService } from '../../../example-ui';
import { AuthService } from '../auth';
import { User } from '../entities/user/model/user.model';
import { registerTmUserModule, TmUserBootstrap } from './tm-user.bootstrap';

describe('TmUserBootstrap', () => {
  beforeEach(() => {
    RouteRegistryService.resetForTests();
    ExampleUiCatalogService.getInstance().clear();
    ModuleHttpInterceptorRegistryService.clearForTests();
  });

  afterEach(() => {
    ModuleHttpInterceptorRegistryService.clearForTests();
    ExampleUiCatalogService.getInstance().clear();
  });

  it('should register tm-user routes with expected priorities', () => {
    registerTmUserModule();

    const status = RouteRegistryService.getInstance().getRegistrationStatus();

    expect(status.modules).toEqual(jasmine.arrayContaining([
      jasmine.objectContaining({ moduleId: 'tm-user-auth', priority: 10 }),
      jasmine.objectContaining({ moduleId: 'tm-user', priority: 50 }),
    ]));
  });

  it('should register the tm-user example UI entry', () => {
    registerTmUserModule();

    const entries = ExampleUiCatalogService.getInstance().getEntries();

    expect(entries).toEqual(jasmine.arrayContaining([
      jasmine.objectContaining({
        id: 'tm-user',
        label: 'Users & Auth',
        landingPath: '/tm-user',
        priority: 50,
      }),
    ]));
  });

  it('should no-op the feature flag bridge when the optional token is unavailable', () => {
    const authService = { currentUser$: new BehaviorSubject<User | null>(null).asObservable() };

    expect(() => new TmUserBootstrap(authService as AuthService, null)).not.toThrow();
  });

  it('should push auth context when the optional feature flag sink is present', () => {
    const userSubject = new BehaviorSubject<User | null>(null);
    const sink = jasmine.createSpyObj('IFeatureFlagContextSink', ['push']);
    const bootstrap = new TmUserBootstrap({ currentUser$: userSubject.asObservable() } as AuthService, sink);

    userSubject.next({
      id: 'user-1',
      email: 'user@example.com',
      firstName: 'User',
      isEmailVerified: true,
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2025-01-01T00:00:00.000Z',
    });

    expect(sink.push).toHaveBeenCalledWith(jasmine.objectContaining({
      userId: 'user-1',
      email: 'user@example.com',
    }));

    bootstrap.disposeForTests();
  });
});

