# Strategy Implementation: comms.http.rest

**Component/Module:** web-angular  
**Strategy:** `comms.http.rest`  
**Category:** comms.http  
**Purpose:** HTTP REST API communication using Angular HttpClient with auth token injection, error handling, and RxJS observables

---

## Implementation Approach

### Overview

Implements RESTful HTTP communication using Angular's HttpClient with functional interceptors for JWT token injection and automatic token refresh on 401. All HTTP operations return RxJS Observables for reactive patterns. Includes error handling, retry logic, and integration with AuthService for authentication.

### Technology Stack

- **HttpClient** - Angular HTTP client
- **HttpInterceptorFn** - Functional HTTP interceptors
- **RxJS Observables** - Reactive HTTP responses
- **AuthInterceptor** - JWT token injection
- **LoadingInterceptor** - Loading state management
- **ErrorInterceptor** - Centralized error handling

### Key Components

- **HttpClient** - Core Angular HTTP service
- **authInterceptor** (`interceptors/auth.interceptor.ts`) - Automatic Bearer token injection
- **loadingInterceptor** (`common/interceptors/loading.interceptor.ts`) - Loading indicator management
- **errorInterceptor** (`common/interceptors/error.interceptor.ts`) - HTTP error transformation
- **Service Classes** - API-specific services (UserService, AuthService, etc.)

---

## Code Patterns

### Basic Usage

```typescript
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class UserService {
  private http = inject(HttpClient);
  private apiUrl = `${environment.user.apiBaseUrl}/users`;

  getUser(userId: string): Observable<User> {
    return this.http.get<User>(`${this.apiUrl}/${userId}`);
  }

  updateUser(userId: string, data: Partial<User>): Observable<User> {
    return this.http.put<User>(`${this.apiUrl}/${userId}`, data);
  }

  deleteUser(userId: string): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/${userId}`);
  }
}
```

### Advanced Patterns

**HttpClient Configuration:**
```typescript
// app.config.ts
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { authInterceptor } from './modules/tm-auth/interceptors/auth.interceptor';
import { loadingInterceptor } from './common/interceptors/loading.interceptor';

export const appConfig: ApplicationConfig = {
  providers: [
    provideHttpClient(
      withInterceptors([
        authInterceptor,
        loadingInterceptor,
      ])
    ),
  ]
};
```

**Auth Token Injection (Automatic):**
```typescript
// authInterceptor automatically adds Bearer token to requests
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const authService = inject(AuthService);
  const token = authService.getToken();

  const isAuthEndpoint = req.url.includes('/auth/');

  if (!isAuthEndpoint && token) {
    req = req.clone({
      setHeaders: {
        Authorization: `Bearer ${token}`
      }
    });
  }

  return next(req).pipe(
    catchError((error: HttpErrorResponse) => {
      if (error.status === 401 && !isAuthEndpoint) {
        // Token expired, auto-refresh and retry
        return authService.refreshToken().pipe(
          switchMap(() => {
            const newToken = authService.getToken();
            const authReq = req.clone({
              setHeaders: { Authorization: `Bearer ${newToken}` }
            });
            return next(authReq);
          }),
          catchError(() => throwError(() => error))
        );
      }
      return throwError(() => error);
    })
  );
};
```

**RxJS Operators:**
```typescript
import { tap, catchError, retry, map } from 'rxjs/operators';

updateProfile(data: UpdateProfileRequest): Observable<User> {
  return this.http.put<User>(`${this.apiUrl}/me`, data).pipe(
    retry(2), // Retry failed requests twice
    tap(user => console.log('Profile updated:', user)),
    map(user => this.transformUser(user)),
    catchError(error => {
      console.error('Update failed:', error);
      return throwError(() => error);
    })
  );
}
```

**Request Options:**
```typescript
// Custom headers, timeouts, response types
this.http.get<User>('/api/users/1', {
  headers: { 'X-Custom-Header': 'value' },
  responseType: 'json',
  observe: 'response', // Get full response including headers
  params: { include: 'profile' },
}).pipe(
  map(response => response.body)
);
```

**Parallel Requests:**
```typescript
import { forkJoin } from 'rxjs';

loadDashboard(): Observable<DashboardData> {
  return forkJoin({
    user: this.userService.getUser(userId),
    stats: this.statsService.getStats(),
    notifications: this.notificationService.getNotifications(),
  });
}
```

---

## Configuration

### Required Settings

**Provider Configuration:**
```typescript
// app.config.ts
import { provideHttpClient, withInterceptors, withFetch } from '@angular/common/http';

export const appConfig: ApplicationConfig = {
  providers: [
    provideHttpClient(
      withInterceptors([authInterceptor, loadingInterceptor]),
      withFetch(), // Use native fetch API
    ),
  ]
};
```

**Environment Configuration:**
```typescript
// environment.ts
export const environment = {
  auth: {
    apiBaseUrl: 'http://api-nest:3000'
  },
  user: {
    apiBaseUrl: 'http://api-nest:3000'
  }
};
```

### Environment Variables

- `API_BASE_URL` - Backend API base URL (configured in environment files)

---

## Best Practices

- ✅ **Use HttpClient** - Never use fetch/XMLHttpRequest directly
- ✅ **Auto token injection** - authInterceptor handles Bearer tokens
- ✅ **Return Observables** - Use RxJS for async operations
- ✅ **Type responses** - Specify generic types: `http.get<User>(...)`
- ✅ **Handle errors** - Use catchError operator in services

---

## Common Pitfalls

### ❌ Not Subscribing to Observables

**Wrong:**
```typescript
// Observable not executed without subscribe!
this.userService.getUser(userId); // Nothing happens
```

**Correct:**
```typescript
this.userService.getUser(userId).subscribe(user => {
  console.log('User loaded:', user);
});
```

### ❌ Manual Token Injection

**Wrong:**
```typescript
// Don't manually add auth headers
const headers = new HttpHeaders({
  'Authorization': `Bearer ${token}` // authInterceptor does this!
});
this.http.get('/api/users', { headers });
```

**Correct:**
```typescript
// authInterceptor handles token automatically
this.http.get('/api/users'); // Token added automatically
```

### ❌ Not Handling Errors

**Wrong:**
```typescript
// Unhandled errors crash the app
this.http.get('/api/users').subscribe(users => {
  this.users = users;
}); // No error handler!
```

**Correct:**
```typescript
this.http.get<User[]>('/api/users').pipe(
  catchError(error => {
    console.error('Failed to load users:', error);
    return of([]); // Return empty array as fallback
  })
).subscribe(users => {
  this.users = users;
});
```

---

## Testing Strategy

### Unit Tests

```typescript
describe('UserService', () => {
  let service: UserService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [UserService]
    });
    service = TestBed.inject(UserService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  it('should fetch user', () => {
    const mockUser: User = { id: '1', email: 'test@example.com' };

    service.getUser('1').subscribe(user => {
      expect(user).toEqual(mockUser);
    });

    const req = httpMock.expectOne('/api/users/1');
    expect(req.request.method).toBe('GET');
    req.flush(mockUser);
  });

  afterEach(() => {
    httpMock.verify(); // Ensure no outstanding requests
  });
});
```

---

## Security Considerations

- ✅ **Auto token injection** - authInterceptor adds Bearer tokens
- ✅ **Token refresh** - Automatic retry on 401 with refreshed token
- ✅ **HTTPS in production** - Always use https:// for production APIs
- ✅ **CORS headers** - Backend must allow web origin
- ✅ **No credentials in URLs** - Never include tokens in query params

---

## Performance Optimization

- **HttpClient reuse** - Single HttpClient instance (provided in root)
- **Connection pooling** - Browser reuses HTTP connections automatically
- **forkJoin** - Parallel requests for independent data
- **switchMap** - Cancel previous requests when new input arrives
- **shareReplay** - Share HTTP response across multiple subscribers

---

## Related Strategies

- `ui.state-management.rxjs` - Observables consumed by components
- `observe.error-reporting.client` - HTTP errors reported automatically
- `ui.angular` - HttpClient integrates with Angular dependency injection
- `auth.jwt` - authInterceptor injects JWT tokens

---

## See Also

- [web-angular.md](../web-angular.md) - Full component/module documentation
- [Angular HttpClient Guide](https://angular.io/guide/http)
- [authInterceptor](../../src/app/modules/tm-auth/interceptors/auth.interceptor.ts)

---

