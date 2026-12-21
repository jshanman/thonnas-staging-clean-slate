# Strategy Implementation: ui.state-management.rxjs

**Component/Module:** web-angular  
**Strategy:** `ui.state-management.rxjs`  
**Category:** ui.state-management  
**Purpose:** Reactive state management using RxJS BehaviorSubjects and Observables for component-service communication

---

## Implementation Approach

### Overview

Implements reactive state management using RxJS primitives (BehaviorSubject, Observable) where services expose state as Observables and components subscribe via async pipe. State changes automatically propagate to all subscribers. Uses BehaviorSubject for state that has current value, plain Observables for event streams.

### Technology Stack

- **RxJS BehaviorSubject** - State holder with current value
- **RxJS Observable** - Read-only state stream exposed to components
- **Angular async pipe** - Automatic subscription management in templates
- **RxJS Operators** - combineLatest, switchMap, map, tap, filter
- **Service-based state** - State managed in Injectable services

### Key Components

- **AuthService** - User authentication state (`currentUser$`, `isUserLoading$`)
- **BehaviorSubject** - Private mutable state
- **Observable** - Public read-only state stream
- **async pipe** - Template subscription (auto-unsubscribe)

---

## Code Patterns

### Basic Service with State

```typescript
import { Injectable } from '@angular/core';
import { BehaviorSubject, Observable } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class UserService {
  // Private mutable state
  private currentUserSubject = new BehaviorSubject<User | null>(null);
  
  // Public read-only stream
  public currentUser$ = this.currentUserSubject.asObservable();

  // Synchronous current value getter
  getCurrentUser(): User | null {
    return this.currentUserSubject.value;
  }

  // Update state
  setCurrentUser(user: User | null): void {
    this.currentUserSubject.next(user);
  }
}
```

### Advanced Patterns

**Component Subscription with async Pipe:**
```typescript
// Component
@Component({
  selector: 'app-profile',
  template: `
    <div *ngIf="currentUser$ | async as user">
      <h1>Welcome, {{ user.email }}</h1>
    </div>
    <div *ngIf="isLoading$ | async">Loading...</div>
  `
})
export class ProfileComponent {
  currentUser$ = this.authService.currentUser$;
  isLoading$ = this.authService.isUserLoading$;

  constructor(private authService: AuthService) {}
}
```

**Combining Multiple Streams:**
```typescript
import { combineLatest } from 'rxjs';
import { map } from 'rxjs/operators';

@Component({
  selector: 'app-dashboard',
  template: `
    <div *ngIf="vm$ | async as vm">
      <p>User: {{ vm.user?.email }}</p>
      <p>Loading: {{ vm.loading }}</p>
      <p>Authenticated: {{ vm.isAuthenticated }}</p>
    </div>
  `
})
export class DashboardComponent {
  vm$ = combineLatest({
    user: this.authService.currentUser$,
    loading: this.authService.isUserLoading$,
  }).pipe(
    map(({ user, loading }) => ({
      user,
      loading,
      isAuthenticated: !!user && !loading,
    }))
  );

  constructor(private authService: AuthService) {}
}
```

**Derived State:**
```typescript
import { map } from 'rxjs/operators';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private currentUserSubject = new BehaviorSubject<User | null>(null);
  public currentUser$ = this.currentUserSubject.asObservable();

  // Derived state - computed from currentUser$
  public isAuthenticated$ = this.currentUser$.pipe(
    map(user => !!user)
  );

  public userEmail$ = this.currentUser$.pipe(
    map(user => user?.email ?? 'Guest')
  );
}
```

**Side Effects with tap:**
```typescript
login(email: string, password: string): Observable<AuthResponse> {
  return this.http.post<AuthResponse>('/api/auth/login', { email, password }).pipe(
    tap(response => {
      // Update state on successful login
      this.storeToken(response.token);
      this.currentUserSubject.next(response.user);
    }),
    tap(() => console.log('Login successful')),
    catchError(error => {
      console.error('Login failed:', error);
      return throwError(() => error);
    })
  );
}
```

---

## Configuration

### Required Settings

**Service Registration:**
```typescript
// Services are providedIn: 'root' (singleton)
@Injectable({ providedIn: 'root' })
export class AuthService {
  // ...
}
```

**No additional configuration needed - RxJS included in @angular/core**

### Environment Variables

- No environment variables (pure state management)

---

## Best Practices

- ✅ **Use BehaviorSubject** - When state has current value
- ✅ **Expose asObservable()** - Public API should be Observable (read-only)
- ✅ **Use async pipe** - Automatic subscription management in templates
- ✅ **combineLatest for multiple streams** - Compose multiple state sources
- ✅ **Unsubscribe in ngOnDestroy** - Only if not using async pipe

---

## Common Pitfalls

### ❌ Exposing BehaviorSubject Directly

**Wrong:**
```typescript
// Exposes .next() method to consumers!
public currentUser = new BehaviorSubject<User | null>(null);
```

**Correct:**
```typescript
// Private mutable state, public read-only stream
private currentUserSubject = new BehaviorSubject<User | null>(null);
public currentUser$ = this.currentUserSubject.asObservable();
```

### ❌ Forgetting to Unsubscribe

**Wrong:**
```typescript
ngOnInit() {
  this.authService.currentUser$.subscribe(user => {
    this.user = user;
  }); // Memory leak!
}
```

**Correct:**
```typescript
// Option 1: Use async pipe (preferred)
user$ = this.authService.currentUser$;
// Template: {{ user$ | async }}

// Option 2: Unsubscribe manually
subscription = this.authService.currentUser$.subscribe(user => {
  this.user = user;
});

ngOnDestroy() {
  this.subscription.unsubscribe();
}
```

---

## Testing Strategy

### Unit Tests

```typescript
describe('AuthService', () => {
  let service: AuthService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(AuthService);
  });

  it('should emit current user', (done) => {
    const mockUser: User = { id: '1', email: 'test@example.com' };

    service.currentUser$.subscribe(user => {
      expect(user).toEqual(mockUser);
      done();
    });

    service.setCurrentUser(mockUser);
  });

  it('should provide synchronous current value', () => {
    const mockUser: User = { id: '1', email: 'test@example.com' };
    service.setCurrentUser(mockUser);

    expect(service.getCurrentUser()).toEqual(mockUser);
  });
});
```

---

## Security Considerations

- ✅ **Immutable state** - Expose Observable, not BehaviorSubject
- ✅ **No sensitive data leaks** - Don't expose tokens in Observables
- ✅ **Validate state changes** - Check permissions before updating state
- ✅ **Clear state on logout** - Reset all state to initial values

---

## Performance Optimization

- **BehaviorSubject over ReplaySubject** - Only stores current value
- **shareReplay(1)** - Share Observable across multiple subscribers
- **async pipe** - Automatic unsubscribe prevents memory leaks
- **distinctUntilChanged** - Skip duplicate emissions
- **combineLatest** - Efficiently merge multiple streams

---

## Related Strategies

- `ui.angular` - RxJS integrates with Angular dependency injection
- `ui.reactive` - Components react to Observable state changes
- `comms.http.rest` - HttpClient returns Observables
- `ui.components` - Components subscribe to service state

---

## See Also

- [web-angular.md](../web-angular.md) - Full component/module documentation
- [RxJS Documentation](https://rxjs.dev/)
- [AuthService](../../src/app/modules/tm-auth/services/auth.service.ts)

---

