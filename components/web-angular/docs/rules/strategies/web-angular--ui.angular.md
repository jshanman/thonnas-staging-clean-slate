# Strategy Implementation: ui.angular

**Component/Module:** web-angular  
**Strategy:** `ui.angular`  
**Category:** ui  
**Purpose:** Angular 17+ framework with standalone components, signals, dependency injection, and reactive forms

---

## Implementation Approach

### Overview

Implements UI using Angular 17+ framework with standalone components (no NgModules), functional route guards, functional HTTP interceptors, dependency injection via `inject()` function, reactive forms, and Material Design components. Follows Angular style guide with TypeScript strict mode.

### Technology Stack

- **Angular 17+** - Modern Angular with standalone APIs
- **TypeScript 5+** - Strict type checking
- **RxJS** - Reactive programming
- **Angular Material** - UI component library
- **Angular Router** - Client-side routing
- **Reactive Forms** - Form validation and state management
- **Signals (future)** - Angular signals for reactive state

### Key Components

- **Standalone Components** - No NgModules, self-contained components
- **Dependency Injection** - `inject()` function for constructor-free DI
- **Functional Guards** - `canActivateFn` type for route protection
- **Functional Interceptors** - `HttpInterceptorFn` for HTTP middleware
- **ApplicationConfig** - Configuration-based app setup

---

## Code Patterns

### Basic Standalone Component

```typescript
import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';

@Component({
  selector: 'app-user-profile',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="profile">
      <h1>{{ user?.name }}</h1>
      <p>{{ user?.email }}</p>
    </div>
  `,
  styles: [`
    .profile { padding: 1rem; }
  `]
})
export class UserProfileComponent {
  user: User | null = null;
}
```

### Advanced Patterns

**Dependency Injection with inject():**
```typescript
import { Component, inject } from '@angular/core';
import { AuthService } from './services/auth.service';

@Component({
  selector: 'app-login',
  standalone: true,
  template: `...`
})
export class LoginComponent {
  // Constructor-free DI using inject()
  private authService = inject(AuthService);
  private router = inject(Router);

  onLogin(email: string, password: string) {
    this.authService.login(email, password).subscribe();
  }
}
```

**Functional Route Guard:**
```typescript
import { inject } from '@angular/core';
import { Router, CanActivateFn } from '@angular/router';
import { AuthService } from './services/auth.service';

export const authGuard: CanActivateFn = (route, state) => {
  const authService = inject(AuthService);
  const router = inject(Router);

  if (!authService.isAuthenticated()) {
    router.navigate(['/auth/login']);
    return false;
  }

  return true;
};

// Usage in routes
export const routes: Routes = [
  { path: 'dashboard', component: DashboardComponent, canActivate: [authGuard] },
];
```

**Application Configuration:**
```typescript
// app.config.ts
import { ApplicationConfig } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideAnimations } from '@angular/platform-browser/animations';

export const appConfig: ApplicationConfig = {
  providers: [
    provideRouter(routes),
    provideHttpClient(withInterceptors([authInterceptor])),
    provideAnimations(),
    { provide: ErrorHandler, useClass: GlobalErrorHandler },
  ]
};
```

**Reactive Forms:**
```typescript
import { Component, inject } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';

@Component({
  selector: 'app-register',
  standalone: true,
  imports: [ReactiveFormsModule],
  template: `
    <form [formGroup]="registerForm" (ngSubmit)="onSubmit()">
      <input formControlName="email" type="email" />
      <div *ngIf="registerForm.get('email')?.errors?.['required']">
        Email is required
      </div>
      <input formControlName="password" type="password" />
      <button type="submit" [disabled]="registerForm.invalid">Register</button>
    </form>
  `
})
export class RegisterComponent {
  private fb = inject(FormBuilder);

  registerForm = this.fb.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required, Validators.minLength(8)]],
  });

  onSubmit() {
    if (this.registerForm.valid) {
      const { email, password } = this.registerForm.value;
      // Handle registration
    }
  }
}
```

**Lifecycle Hooks:**
```typescript
import { Component, OnInit, OnDestroy } from '@angular/core';

@Component({
  selector: 'app-user-list',
  standalone: true,
  template: `...`
})
export class UserListComponent implements OnInit, OnDestroy {
  ngOnInit() {
    // Initialize component
    this.loadUsers();
  }

  ngOnDestroy() {
    // Cleanup
    this.subscriptions.unsubscribe();
  }
}
```

---

## Configuration

### Required Settings

**Bootstrap Configuration:**
```typescript
// main.ts
import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { AppComponent } from './app/app.component';

bootstrapApplication(AppComponent, appConfig)
  .catch(err => console.error(err));
```

**TypeScript Configuration:**
```json
// tsconfig.json
{
  "compilerOptions": {
    "strict": true,
    "strictNullChecks": true,
    "noImplicitAny": true
  }
}
```

### Environment Variables

- No environment variables (Angular configuration in environment files)

---

## Best Practices

- ✅ **Use standalone components** - No NgModules in new code
- ✅ **Use inject() function** - Cleaner than constructor DI
- ✅ **Functional guards** - CanActivateFn over class-based guards
- ✅ **Functional interceptors** - HttpInterceptorFn over class-based
- ✅ **Type everything** - Enable strict TypeScript mode

---

## Common Pitfalls

### ❌ Forgetting Imports in Standalone Components

**Wrong:**
```typescript
@Component({
  selector: 'app-user',
  standalone: true,
  // Missing imports!
  template: `<div *ngIf="user">{{ user.name }}</div>`
})
```

**Correct:**
```typescript
@Component({
  selector: 'app-user',
  standalone: true,
  imports: [CommonModule], // Import NgIf directive
  template: `<div *ngIf="user">{{ user.name }}</div>`
})
```

### ❌ Not Handling Async Properly

**Wrong:**
```typescript
ngOnInit() {
  this.userService.getUser().subscribe(user => {
    this.user = user;
  }); // Subscription not cleaned up!
}
```

**Correct:**
```typescript
// Use async pipe (preferred)
user$ = this.userService.getUser();
// Template: {{ user$ | async }}

// OR manually unsubscribe
private destroy$ = new Subject<void>();

ngOnInit() {
  this.userService.getUser()
    .pipe(takeUntil(this.destroy$))
    .subscribe(user => this.user = user);
}

ngOnDestroy() {
  this.destroy$.next();
  this.destroy$.complete();
}
```

---

## Testing Strategy

### Unit Tests

```typescript
describe('LoginComponent', () => {
  let component: LoginComponent;
  let authService: jasmine.SpyObj<AuthService>;

  beforeEach(() => {
    authService = jasmine.createSpyObj('AuthService', ['login']);

    TestBed.configureTestingModule({
      imports: [LoginComponent],
      providers: [
        { provide: AuthService, useValue: authService }
      ]
    });

    const fixture = TestBed.createComponent(LoginComponent);
    component = fixture.componentInstance;
  });

  it('should call authService.login', () => {
    authService.login.and.returnValue(of({}));

    component.onLogin('test@example.com', 'password');

    expect(authService.login).toHaveBeenCalledWith('test@example.com', 'password');
  });
});
```

---

## Security Considerations

- ✅ **Sanitize HTML** - Angular sanitizes by default
- ✅ **Use route guards** - Protect authenticated routes
- ✅ **Validate forms** - Client-side validation with Validators
- ✅ **CSRF protection** - HttpClient includes XSRF token
- ✅ **Content Security Policy** - Configure CSP headers

---

## Performance Optimization

- **OnPush change detection** - Use for performance-critical components
- **TrackBy functions** - Optimize *ngFor rendering
- **Lazy loading** - Load routes on demand
- **async pipe** - Automatic subscription management
- **Pure pipes** - Use pure pipes for transforms

---

## Related Strategies

- `ui.state-management.rxjs` - RxJS state management in Angular services
- `ui.reactive` - Reactive patterns with Observables
- `ui.components` - Reusable Angular components
- `comms.http.rest` - HttpClient for API communication

---

## See Also

- [web-angular.md](../web-angular.md) - Full component/module documentation
- [Angular Documentation](https://angular.io/docs)
- [Angular Style Guide](https://angular.io/guide/styleguide)

---

