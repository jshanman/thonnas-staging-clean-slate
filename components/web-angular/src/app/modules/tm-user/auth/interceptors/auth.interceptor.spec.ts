import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';

import {
  ModuleHttpInterceptorRegistryService,
  moduleHttpInterceptorBridge
} from '../../../../common/interceptors/module-http-interceptor-registry';
import { AuthService } from '../services/auth.service';
import { authInterceptor } from './auth.interceptor';

describe('authInterceptor module registration', () => {
  let httpMock: HttpTestingController;

  beforeEach(() => {
    ModuleHttpInterceptorRegistryService.clearForTests();
    ModuleHttpInterceptorRegistryService.registerInterceptor({
      id: 'tm-user.auth',
      interceptor: authInterceptor
    });

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([moduleHttpInterceptorBridge])),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { getToken: () => 'test-token', refreshToken: () => null } },
        { provide: Router, useValue: { navigate: jasmine.createSpy('navigate') } },
      ]
    });

    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
    ModuleHttpInterceptorRegistryService.clearForTests();
  });

  it('should add Authorization header to non-auth requests through the module bridge', () => {
    const http = TestBed.inject(HttpClient);

    http.get('/api/v1/users/me').subscribe();

    const req = httpMock.expectOne('/api/v1/users/me');
    expect(req.request.headers.get('Authorization')).toBe('Bearer test-token');
    req.flush({});
  });
});

