---
alwaysApply: true
description: 
---

# Component: Web - Angular

## Summary

User-facing web application built with Angular 17. Includes authentication flows, feature flag integration, client error reporting, and MQTT real-time updates.

## When to Use

Use for user-facing web applications requiring rich interactivity, real-time updates, and modern UI frameworks.

**Specific Use Cases**:
- Single-page applications (SPAs)
- Interactive dashboards and admin panels
- Form-heavy applications with complex validation
- Real-time collaborative applications
- Applications requiring TypeScript type safety
- Enterprise web applications
- Progressive Web Apps (PWAs)
- Applications with complex state management
- Real-time notifications and updates
- Feature flag-driven UI experiences

## When NOT to Use

Avoid for mobile apps or when server-side rendering is required.

**Anti-patterns**:
- Native mobile applications (use mobile-flutter)
- Simple static websites
- Server-side rendered applications (use Next.js or similar)
- SEO-critical marketing sites
- When React/Vue ecosystem is preferred

## Technology Stack

- **Framework**: Angular 17+
- **Language**: TypeScript
- **State Management**: RxJS, NgRx (if needed)
- **UI**: Angular Material, custom components
- **Forms**: Reactive Forms
- **HTTP**: HttpClient with interceptors
- **Real-time**: MQTT.js for pub/sub
- **Testing**: Jasmine, Karma
- **Build**: Angular CLI, Webpack

## Integration Points

- **APIs**: REST API calls to backend services
- **Authentication**: JWT token-based auth
- **Feature Flags**: Feature flag SDK integration
- **Error Reporting**: Client-side error tracking
- **Real-time**: MQTT WebSocket connection for live updates
- **Storage**: LocalStorage, SessionStorage

## Configuration

Angular application configuration includes:
- Environment files (dev, staging, prod)
- API endpoint URLs
- Feature flag keys
- Error reporting configuration
- MQTT broker URLs
- Authentication settings

---

# Angular Framework Guidelines


globs:
  - "web/**/*.ts"
  - "web/**/*.html"
  - "web/**/*.scss"
  - "web/**/*.css"
  - "web/**/package.json"
  - "web/**/tsconfig.json"
  - "web/**/*.spec.ts"
Angular/TypeScript/SASS expert. Scalable, high-performance apps. Type safety, Angular style guide.

## Core Principles

Adapt frontend to API, don't change API. Immutability/pure functions in services. Component composition over inheritance (favor composition). Descriptive naming: `isUserLoggedIn`, `userPermissions`, `fetchData()`. Type safety: Interfaces for models, strict typing, no `any`. Full TypeScript utilization: Define specific types, ensure reliability/ease of refactoring. Organized structure: imports â†’ class â†’ properties â†’ methods â†’ exports. Optional chaining (`?.`) and nullish coalescing (`??`) for null/undefined safety. Standalone components for reusability. Signals for reactive state management. Use `inject()` function to reduce boilerplate. File naming: Kebab-case for all files (`user-profile.component.ts`). File suffixes: `*.component.ts`, `*.service.ts`, `*.module.ts`, `*.directive.ts`, `*.pipe.ts`, `*.spec.ts`. Coding standards: Single quotes, 2-space indent, avoid trailing whitespace/unused vars, prefer `const`, template literals. Async pipe for observables. Lazy loading for feature modules. Accessibility: Semantic HTML, ARIA attributes. `NgOptimizedImage` for images. Deferrable views for non-essential components.

Import order: 1. Angular core/common, 2. RxJS, 3. Angular modules (FormsModule etc), 4. Core app, 5. Shared, 6. Environment, 7. Relative. Error handling: Custom error types/error factories in services/components. Form validation: Angular validation system or custom validators. Testing: Arrange-Act-Assert pattern, high coverage for services/components/utilities. Headless browser testing (MANDATORY): Playwright for pages with user input. Coverage: Client-side validation (required/format/custom), server-side errors (business logic/server/network), combined error scenarios, successful flows with various inputs, form interaction/UX (clearing/recovery/loading), edge cases (long inputs/special chars/rapid submission). Test structure: Page Object pattern or helper functions. API mocking: Route interception for deterministic tests. Accessibility testing: Verify ARIA labels/roles/keyboard nav. Use `data-testid` for critical elements. Navigation with async guards (CRITICAL): Use click navigation, NOT `page.goto()` for async guards (guards returning `Observable<boolean>`). `page.goto()` doesn't wait for guard observables, causing redirects. Clicking links triggers Angular routing correctly:
```typescript
// âŒ WRONG
await page.goto('/profile');

// âœ… CORRECT
await page.click('a[href="/profile"]');

// âœ… ALSO CORRECT: Helper function
async function navigateToProfile(page) {
  const currentUrl = page.url();
  if (!currentUrl.includes('/welcome') && !currentUrl.includes('/dashboard')) {
    await page.goto('/welcome');
    await page.waitForLoadState('networkidle');
  }
  await page.click('a[href="/profile"]');
  await page.waitForLoadState('networkidle');
}
```
Performance: trackBy with `ngFor`, pure pipes for heavy operations, signals to reduce re-renders, `NgOptimizedImage`, avoid direct DOM manipulation. Security: Angular sanitization, avoid `innerHTML`, sanitize dynamic content. Web Vitals: Optimize LCP, INP, CLS.

## Authentication State (MANDATORY)

AuthService is single source of truth (CRITICAL). NEVER duplicate user state in components. ALWAYS subscribe to `currentUser$` and `isUserLoading$`. NEVER use `currentUser?.id`, ALWAYS use `authService.getCurrentUserId()`. Observable architecture (DO NOT DEVIATE): `currentUser$: Observable<User | null>`, `isUserLoading$: Observable<boolean>`, `getCurrentUserId(): string | null` (SOURCE OF TRUTH, extracts from JWT), `getCurrentUser(): User | null` (sync access, may be null during load), `isAuthenticated(): boolean` (token validity).

Component initialization pattern (REQUIRED):
```typescript
export class Component implements OnInit, OnDestroy {
  currentUser: User | null = null;
  isLoadingUser = false;
  private destroy$ = new Subject<void>();
  constructor(private authService: AuthService) {}
  ngOnInit(): void {
    this.authService.currentUser$.pipe(takeUntil(this.destroy$)).subscribe(u => this.currentUser = u);
    this.authService.isUserLoading$.pipe(takeUntil(this.destroy$)).subscribe(l => this.isLoadingUser = l);
  }
  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }
}
```

Template loading state (REQUIRED):
```html
<div *ngIf="isLoadingUser">Loading...</div>
<div *ngIf="!isLoadingUser && currentUser"><!-- User content --></div>
```

User ID operations (MANDATORY): `const userId = this.authService.getCurrentUserId(); if (!userId) { this.router.navigate(['/auth/login']); return; } this.service.operation(userId, data);`. AuthGuard implementation (EXACT):
```typescript
canActivate(route: ActivatedRouteSnapshot, state: RouterStateSnapshot): Observable<boolean> | boolean {
  if (!this.authService.isAuthenticated()) {
    this.router.navigate(['/auth/login'], { queryParams: { returnUrl: state.url } });
    return false;
  }
  return combineLatest([this.authService.currentUser$, this.authService.isUserLoading$]).pipe(
    filter(([u, l]) => !l),
    take(1),
    map(([u]) => u ? true : (this.router.navigate(['/auth/login'], { queryParams: { returnUrl: state.url } }), false))
  );
}
```

Service state sync (REQUIRED): `updateProfile(userId, data).pipe(tap(u => this.authService.updateCurrentUser(u)))`. Anti-patterns: `if (this.currentUser?.id)`, `this.currentUser.id` directly in operations, navigation before `isUserLoading$` false, local user state instead of subscribe, missing `takeUntil(destroy$)`, no loading state in template. Auto-fix patterns: Replace `if (!this.currentUser?.id) return;` with `const userId = this.authService.getCurrentUserId(); if (!userId) { this.router.navigate(['/auth/login']); return; }`. Replace `this.service.call(this.currentUser.id, data)` with `const userId = this.authService.getCurrentUserId(); if (!userId) return; this.service.call(userId, data)`. State flow: Login/Register â†’ `currentUser$` populated â†’ `isUserLoading$` = false. App Init â†’ `isUserLoading$` = true â†’ Fetch user â†’ `currentUser$` populated â†’ `isUserLoading$` = false. Profile Update â†’ API â†’ `authService.updateCurrentUser()` â†’ `currentUser$` updated. Logout â†’ Clear tokens â†’ `currentUser$` = null â†’ `isUserLoading$` = false.

## Angular DI Convention (CRITICAL - AI DIRECTIVE)

**ALWAYS prefer Angular's built-in DI patterns over custom implementations. NEVER create manual registration systems, custom initializers, or non-DI patterns when Angular DI can handle it.**

**Module Autonomy Pattern (USE THIS):**
```typescript
// ✅ CORRECT: Autonomous module using providedIn: 'root'
@Injectable({ providedIn: 'root' })
export class ModuleInitializer {
  constructor(private registry: SomeRegistryService) {
    // Auto-runs during Angular bootstrap
    this.registry.register({ ... });
  }
}
// No imports needed in app.config.ts - module self-initializes!

// ❌ WRONG: Manual registration in app.config.ts
export const appConfig = {
  providers: [
    { provide: APP_INITIALIZER, useFactory: () => setupModule(), ... }
  ]
};
```

**Key Principles:**
1. **providedIn: 'root'**: Services auto-instantiate, no imports in app.config.ts
2. **Constructor injection**: All dependencies via DI, never `new ClassName()`
3. **Zero configuration**: Modules self-register just by existing in codebase
4. **Module-agnostic**: app.config.ts never imports module-specific code
5. **Fully decoupled**: Modules work independently, no cross-dependencies
6. **100% mockable**: All dependencies injectable, every service testable
7. **No manual wiring**: Let Angular DI handle instantiation and lifecycle

**When adding cross-cutting concerns (error handling, logging, telemetry, etc.):**
- ✅ Create service with `providedIn: 'root'` in each module
- ✅ Register in constructor using injected registry service
- ✅ Module auto-initializes, zero config needed elsewhere
- ❌ NEVER create provider functions requiring app.config.ts imports
- ❌ NEVER use APP_INITIALIZER with manual factory functions
- ❌ NEVER create custom registration patterns outside Angular DI

**Effect:** Modules are truly autonomous. Add/remove by creating/deleting folder. No changes to app.config.ts ever.

## Module Pattern (MANDATORY)

Structure:
```
src/app/modules/{module-name}/
â”œâ”€â”€ components/{component}/{component}.component.ts
â”œâ”€â”€ services/{module}.service.ts
â”œâ”€â”€ guards/{module}.guard.ts (if needed)
â”œâ”€â”€ interceptors/{module}.interceptor.ts (if needed)
â”œâ”€â”€ models/{module}.models.ts
â”œâ”€â”€ tests/{module}.service.spec.ts
â””â”€â”€ index.ts (MANDATORY: public API exports)
```

Dependency injection (MANDATORY): All services `@Injectable({providedIn: 'root'})`. Constructor injection or `inject()`. No direct instantiation. Interface-based when applicable. Module isolation: No cross-module concrete imports, use shared interfaces.

```typescript
// âœ… CORRECT
@Injectable({providedIn: 'root'})
export class MqttService {
  constructor(private http: HttpClient, private config: ConfigService) {}
}

// âœ… CORRECT: Interface dependency
export interface IUserRepository {
  getUser(id: string): Observable<User>;
}
@Injectable({providedIn: 'root'})
export class UserService {
  constructor(private repository: IUserRepository, private http: HttpClient) {}
}

// âŒ WRONG
export class MqttService {
  private http = new HttpClient(); // Direct instantiation
}
```

Module isolation: Each module exports via `index.ts`. Cross-module: Use shared interfaces in `core/interfaces/`.

```typescript
// modules/mqtt/index.ts
export { MqttService } from './services/mqtt.service';
export type { MqttMessage } from './models/mqtt.models';

// âœ… CORRECT
import { MqttService } from '../mqtt';

// âœ… CORRECT: Shared interface
import { IMqttClient } from '../../../core/interfaces/mqtt-client.interface';

// âŒ WRONG
import { MqttService } from '../mqtt/services/mqtt.service'; // Concrete import
```

Testability pattern:
```typescript
describe('AuthService', () => {
  let service: AuthService;
  let httpMock: HttpTestingController;
  let notificationService: jasmine.SpyObj<NotificationService>;
  beforeEach(() => {
    notificationService = jasmine.createSpyObj('NotificationService', ['showError']);
    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [
        AuthService,
        { provide: NotificationService, useValue: notificationService }
      ]
    });
    service = TestBed.inject(AuthService);
    httpMock = TestBed.inject(HttpTestingController);
  });
});
```

Component pattern:
```typescript
@Component({selector: 'app-profile', standalone: true})
export class ProfileComponent implements OnInit, OnDestroy {
  private destroy$ = new Subject<void>();
  constructor(private userService: UserService, private authService: AuthService) {}
  ngOnInit(): void {
    this.authService.currentUser$.pipe(takeUntil(this.destroy$)).subscribe(/* ... */);
  }
  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }
}
```

## Enforcement Checklist

- [ ] Service has `@Injectable({providedIn: 'root'})`
- [ ] Dependencies via constructor or `inject()`
- [ ] No direct instantiation
- [ ] Module has `index.ts` exporting public API
- [ ] Cross-module uses interfaces, not concrete classes
- [ ] Testable with mocked dependencies
- [ ] SOLID principles followed
- [ ] Independently testable
- [ ] No circular dependencies

## Mandatory Rules

1. Module isolation: Fully decoupled, self-contained (MANDATORY)
2. Dependency injection: All via constructor/`inject()`, no direct instantiation (MANDATORY)
3. Interface-based: Cross-module uses interfaces/types, not concrete classes (MANDATORY)
4. Public API: Each module exports via `index.ts` (MANDATORY)
5. Injectable services: All services use `@Injectable()` (MANDATORY)
6. SOLID: Single responsibility, dependency inversion, interface segregation (MANDATORY)
7. Testability: Mock-anything, all dependencies injectable/mockable (MANDATORY)
8. Service layer: Business logic in services, components are thin (MANDATORY)

