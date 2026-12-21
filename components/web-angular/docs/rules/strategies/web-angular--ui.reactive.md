# Strategy Implementation: ui.reactive

**Component/Module:** web-angular  
**Strategy:** `ui.reactive`  
**Category:** ui  
**Purpose:** Reactive UI updates using RxJS Observables, async pipe, and reactive data streams for automatic view updates

---

## Implementation Approach

### Overview

Implements reactive UI patterns where templates automatically update when Observable streams emit new values. Uses async pipe for subscription management, RxJS operators for data transformation, and service-exposed Observables for reactive data flow. Components declare dependencies on Observable streams, templates subscribe via async pipe, and views update automatically on emissions.

### Technology Stack

- **RxJS Observables** - Reactive data streams
- **async pipe** - Template subscription management
- **RxJS Operators** - map, filter, combineLatest, switchMap, debounceTime
- **BehaviorSubject** - State streams with current value
- **Angular Change Detection** - Automatic view updates

### Key Components

- **async pipe** - Automatic subscribe/unsubscribe in templates
- **Observable streams** - Service-exposed reactive data
- **RxJS operators** - Data transformation pipelines
- **OnPush change detection** - Performance optimization with Observables

---

## Code Patterns

### Basic Reactive Component

```typescript
import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Observable } from 'rxjs';

@Component({
  selector: 'app-user-profile',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div *ngIf="user$ | async as user; else loading">
      <h1>{{ user.name }}</h1>
      <p>{{ user.email }}</p>
    </div>
    <ng-template #loading>Loading...</ng-template>
  `
})
export class UserProfileComponent {
  private userService = inject(UserService);
  
  // Observable exposed to template
  user$ = this.userService.currentUser$;
}
```

### Advanced Patterns

**Combining Multiple Observables:**
```typescript
import { Component } from '@angular/core';
import { combineLatest } from 'rxjs';
import { map } from 'rxjs/operators';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div *ngIf="vm$ | async as vm">
      <p>User: {{ vm.user.name }}</p>
      <p>Orders: {{ vm.orders.length }}</p>
      <p>Notifications: {{ vm.notifications.length }}</p>
    </div>
  `
})
export class DashboardComponent {
  vm$ = combineLatest({
    user: this.userService.currentUser$,
    orders: this.orderService.orders$,
    notifications: this.notificationService.notifications$,
  }).pipe(
    map(({ user, orders, notifications }) => ({
      user,
      orders,
      notifications,
      hasUnreadNotifications: notifications.some(n => !n.read),
    }))
  );

  constructor(
    private userService: UserService,
    private orderService: OrderService,
    private notificationService: NotificationService
  ) {}
}
```

**Reactive Search with Debounce:**
```typescript
import { Component } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { switchMap, debounceTime, distinctUntilChanged } from 'rxjs/operators';

@Component({
  selector: 'app-search',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule],
  template: `
    <input [formControl]="searchControl" placeholder="Search..." />
    <div *ngFor="let result of results$ | async">
      {{ result.name }}
    </div>
  `
})
export class SearchComponent {
  searchControl = new FormControl('');

  results$ = this.searchControl.valueChanges.pipe(
    debounceTime(300), // Wait 300ms after typing stops
    distinctUntilChanged(), // Skip if value hasn't changed
    switchMap(query => this.searchService.search(query ?? ''))
  );

  constructor(private searchService: SearchService) {}
}
```

**Conditional Rendering with Observables:**
```typescript
@Component({
  selector: 'app-auth-status',
  standalone: true,
  imports: [CommonModule],
  template: `
    <!-- Loading state -->
    <div *ngIf="isLoading$ | async">Loading...</div>

    <!-- Authenticated state -->
    <div *ngIf="(isAuthenticated$ | async) && !(isLoading$ | async)">
      Welcome, {{ (currentUser$ | async)?.name }}!
    </div>

    <!-- Unauthenticated state -->
    <div *ngIf="!(isAuthenticated$ | async) && !(isLoading$ | async)">
      <button (click)="login()">Login</button>
    </div>
  `
})
export class AuthStatusComponent {
  currentUser$ = this.authService.currentUser$;
  isLoading$ = this.authService.isUserLoading$;
  isAuthenticated$ = this.authService.isAuthenticated$;

  constructor(private authService: AuthService) {}
}
```

**OnPush Change Detection with Observables:**
```typescript
import { Component, ChangeDetectionStrategy } from '@angular/core';

@Component({
  selector: 'app-users',
  standalone: true,
  imports: [CommonModule],
  changeDetection: ChangeDetectionStrategy.OnPush, // Performance optimization
  template: `
    <div *ngFor="let user of users$ | async">
      {{ user.name }}
    </div>
  `
})
export class UsersComponent {
  users$ = this.userService.getUsers();

  constructor(private userService: UserService) {}
}
```

**Error Handling in Templates:**
```typescript
import { Component } from '@angular/core';
import { catchError, of } from 'rxjs';

@Component({
  selector: 'app-users',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div *ngIf="users$ | async as users; else error">
      <div *ngFor="let user of users">{{ user.name }}</div>
    </div>
    <ng-template #error>
      <p>Failed to load users</p>
    </ng-template>
  `
})
export class UsersComponent {
  users$ = this.userService.getUsers().pipe(
    catchError(error => {
      console.error('Failed to load users:', error);
      return of([]); // Return empty array as fallback
    })
  );

  constructor(private userService: UserService) {}
}
```

---

## Configuration

### Required Settings

**No additional configuration - RxJS included with Angular**

**OnPush Change Detection (Optional):**
```typescript
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  // ...
})
```

### Environment Variables

- No environment variables (reactive patterns are code-level)

---

## Best Practices

- ✅ **Use async pipe** - Automatic subscription management
- ✅ **Declare Observables with $** - Naming convention (user$, orders$)
- ✅ **OnPush with Observables** - Performance optimization
- ✅ **combineLatest for multiple streams** - Efficient composition
- ✅ **Error handling** - Use catchError in pipes

---

## Common Pitfalls

### ❌ Multiple async Pipes on Same Observable

**Wrong:**
```html
<!-- Creates 3 separate subscriptions! -->
<div *ngIf="user$ | async">
  <h1>{{ (user$ | async)?.name }}</h1>
  <p>{{ (user$ | async)?.email }}</p>
</div>
```

**Correct:**
```html
<!-- Single subscription with template variable -->
<div *ngIf="user$ | async as user">
  <h1>{{ user.name }}</h1>
  <p>{{ user.email }}</p>
</div>
```

### ❌ Not Handling Loading/Error States

**Wrong:**
```html
<!-- What happens while loading? What if error occurs? -->
<div *ngFor="let user of users$ | async">
  {{ user.name }}
</div>
```

**Correct:**
```html
<div *ngIf="users$ | async as users; else loading">
  <div *ngIf="users.length > 0; else empty">
    <div *ngFor="let user of users">{{ user.name }}</div>
  </div>
  <ng-template #empty>No users found</ng-template>
</div>
<ng-template #loading>Loading users...</ng-template>
```

---

## Testing Strategy

### Unit Tests

```typescript
describe('UserProfileComponent', () => {
  let component: UserProfileComponent;
  let userService: jasmine.SpyObj<UserService>;

  beforeEach(() => {
    userService = jasmine.createSpyObj('UserService', [], {
      currentUser$: of({ id: '1', name: 'Test', email: 'test@example.com' })
    });

    TestBed.configureTestingModule({
      imports: [UserProfileComponent],
      providers: [{ provide: UserService, useValue: userService }]
    });

    const fixture = TestBed.createComponent(UserProfileComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should display user name', () => {
    const compiled = fixture.nativeElement;
    expect(compiled.querySelector('h1').textContent).toContain('Test');
  });
});
```

---

## Security Considerations

- ✅ **Sanitize Observable data** - Validate before displaying
- ✅ **Handle errors gracefully** - Don't expose sensitive error details
- ✅ **Use async pipe** - Prevents memory leaks from forgotten unsubscribe
- ✅ **Validate stream data** - Check for null/undefined before rendering
- ✅ **Rate limit user input** - Use debounceTime for search/filter

---

## Performance Optimization

- **OnPush change detection** - Only check when Observables emit
- **async pipe** - Automatic unsubscribe prevents memory leaks
- **shareReplay(1)** - Share Observable across multiple subscribers
- **distinctUntilChanged** - Skip duplicate emissions
- **debounceTime** - Reduce update frequency for expensive operations

---

## Related Strategies

- `ui.state-management.rxjs` - Service state exposed as Observables
- `ui.angular` - Angular framework with reactive support
- `ui.components` - Components consume Observable data
- `comms.http.rest` - HttpClient returns Observables

---

## See Also

- [web-angular.md](../web-angular.md) - Full component/module documentation
- [RxJS Documentation](https://rxjs.dev/)
- [Angular async pipe](https://angular.io/api/common/AsyncPipe)

---

