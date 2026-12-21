# web-angular: Coding Draft Guidance

When implementing tasks that target the Angular web application, follow these Angular-specific patterns and conventions.

## Module Placement (MOST CRITICAL — L11)

**Every business use case task MUST place code under `src/app/modules/`.**

### Marketplace Module (`tm-*` prefix)

```
web-angular/src/app/modules/tm-{name}/
├── components/
│   ├── {feature}-list/
│   │   ├── {feature}-list.component.ts
│   │   ├── {feature}-list.component.html
│   │   ├── {feature}-list.component.scss
│   │   └── {feature}-list.component.spec.ts
│   └── {feature}-detail/
│       └── ...
├── services/
│   └── {name}.service.ts
├── models/
│   └── {name}.model.ts
├── routes/
│   └── {name}.routes.ts
└── __tests__/
```

### Local Module (no prefix)

```
web-angular/src/app/modules/{name}/
├── components/
├── services/
├── models/
├── routes/
└── __tests__/
```

### Component-Level

Application shell files: `angular.json`, `src/environments/`, `src/main.ts`, `src/app/app.config.ts`.

**NEVER** place business logic outside `src/app/modules/`.
**NEVER** use `tm-*` prefix for modules that aren't from the Thonnas marketplace (L19).

## Standalone Components (CRITICAL)

**All new components MUST be standalone — no NgModules.**

```typescript
// @intent Create standalone health dashboard component
@Component({
  selector: 'app-health-dashboard',
  standalone: true,
  imports: [CommonModule, MatCardModule, MatIconModule],
  templateUrl: './health-dashboard.component.html',
  styleUrls: ['./health-dashboard.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HealthDashboardComponent {
  // ...
}
```

**Rules:**
- `standalone: true` on every new component
- `changeDetection: ChangeDetectionStrategy.OnPush` on every new component
- Import dependencies directly (not via NgModule)

## Dependency Injection (CRITICAL)

**Use `inject()` function — NOT constructor injection.**

```typescript
// ✅ CORRECT — inject() function
export class HealthDashboardComponent {
  private readonly healthService = inject(HealthService);
  private readonly router = inject(Router);
}

// ❌ WRONG — constructor injection
export class HealthDashboardComponent {
  constructor(
    private readonly healthService: HealthService,
    private readonly router: Router,
  ) {}
}
```

## Reactive State Management (CRITICAL)

### Signals for Local State

```typescript
// @intent Track loading and error states reactively
export class HealthDashboardComponent {
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly healthData = signal<HealthCheck[]>([]);

  // Derived state via computed
  protected readonly healthyCount = computed(() =>
    this.healthData().filter(h => h.status === 'healthy').length
  );
}
```

### Async Pipe for Observables

```html
<!-- ✅ CORRECT — async pipe, no manual subscribe -->
@if (healthChecks$ | async; as checks) {
  @for (check of checks; track check.id) {
    <app-health-card [check]="check" />
  }
}

<!-- ❌ WRONG — manual subscription in component -->
```

**Rules:**
- Use `signal()` for component-local state
- Use `computed()` for derived values
- Use `effect()` for side effects from state changes
- Use `| async` pipe in templates — **NO** manual `.subscribe()` in templates
- **NO** manual `ngOnDestroy` unsubscribe patterns for template-consumed observables

## Accessibility (REQUIRED)

Every UI component MUST include:

```html
<!-- @intent Accessible health status with icon + text (not color-alone) -->
<div role="status"
     [attr.aria-label]="'Health status: ' + check.status">
  <mat-icon>{{ check.status === 'healthy' ? 'check_circle' : 'error' }}</mat-icon>
  <span>{{ check.statusLabel }}</span>
</div>

<!-- @intent Keyboard-navigable action button -->
<button mat-raised-button
        (click)="refresh()"
        (keydown.enter)="refresh()"
        aria-label="Refresh health checks">
  Refresh
</button>
```

**Rules:**
- ARIA attributes on all interactive elements
- Keyboard navigation: Tab, Enter, Escape for all interactions
- Color + icon indicators: Never use color alone for status
- `aria-live` regions for dynamic content updates
- Focus trapping in modals, focus restoration on close

## Form Handling

```typescript
// @intent Reactive form with typed validation
export class ConfigFormComponent {
  private readonly fb = inject(FormBuilder);

  protected readonly form = this.fb.group({
    name: ['', [Validators.required, Validators.minLength(3)]],
    interval: [5000, [Validators.required, Validators.min(1000)]],
  });
}
```

**Rules:**
- Use `FormBuilder` with typed `FormGroup`
- Show inline validation errors per field
- Track dirty/pristine/touched states
- Warn on navigation with unsaved changes (CanDeactivate guard)

## API Communication

```typescript
// @intent Typed HTTP service for health API
@Injectable({ providedIn: 'root' })
export class HealthService {
  private readonly http = inject(HttpClient);

  getHealthChecks(): Observable<HealthCheck[]> {
    return this.http.get<HealthCheck[]>('/api/health');
  }
}
```

**Rules:**
- All `HttpClient` calls return typed observables
- Error handling: display user-friendly messages
- Loading states: show indicators during API calls
- Auth tokens via interceptor (not manual headers)

## Performance

- **Lazy loading**: Feature routes loaded on demand via `loadComponent`
- **Virtual scrolling**: Lists > 100 items use `cdk-virtual-scroll`
- **OnPush**: All new components use `ChangeDetectionStrategy.OnPush`
- **Track functions**: All `@for` loops use `track` for efficient rendering

## Feature Flags

- New user-facing features gated by feature flags
- Flag name convention: `{module}.{feature}.{variant}`
- Provide fallback UI when flag is off
- Show skeleton/placeholder while flags load

## Testing

- Component tests: rendering, user interactions, state changes
- Service tests: `HttpClientTestingModule` for API calls
- Accessibility tests: Include a11y checks in component tests
- Test file location: `.spec.ts` alongside component files

## Module-agnostic shell

Shell files are any files under `src/app/` that are not inside
`src/app/modules/`. Shell files may import only Angular/framework APIs, `rxjs`,
`src/app/common/**`, `src/app/example-ui/**`, and the CLI-managed
`src/app/bootstrap/installed-modules.ts` manifest. They must not import
`src/app/modules/tm-*`, render module-specific UI, or branch on module-specific
auth, feature-flag, notification, MQTT, or error-reporting state.

Modules contribute durable routes via `RouteRegistryService` from
`src/app/modules/<module>/bootstrap/<module>.bootstrap.ts`. Modules contribute
starter showcase cards via `ExampleUiCatalogService` and module-owned
`src/app/modules/<module>/example-ui/**` files. The shell launcher under
`src/app/example-ui/**` renders generic `ExampleUiCatalogEntry` data only.

`example-ui/` is starter-only. Generated production apps should delete or
replace `src/app/example-ui/**`, module `example-ui/**` pages, and
`thonnas.example_ui` registrations before launch while preserving durable
routes, providers, bootstrap files, and package metadata.

Modules may import another module only when the dependency is declared in their
own `thonnas-package.json` `dependencies` or `optionalDependencies`. Prefer the
dependency module's public barrel (`../tm-other`) and do not deep-import
another module's internal pages, services, stores, or example UI.

Feature-owned Playwright E2E tests belong under
`src/app/modules/<module>/e2e/` with module-local fixtures. Keep root `e2e/`
for shell launcher tests or intentional cross-module full-app smoke tests only.

Run `npm run lint:shell` and `npm run lint:modules` after changing shell or
module wiring. Run `npm run validate:extractions` before publishing module
changes or tagging a module release.

## Post-Task Quality Gate (IMPORTANT)

**After completing EACH task during `/code-it`, run these checks before moving to the next task:**

1. **Lint the changed module:** `npx ng lint --files "src/app/modules/{module-name}/**/*.ts"` — fix any lint errors immediately
2. **Run the module's unit tests:** `npx ng test --watch=false --include="src/app/modules/{module-name}/**/*.spec.ts"` — fix any test failures immediately
3. **If component-level files changed** (e.g., `app.config.ts`, `main.ts`): Run `npx ng build --configuration=development` to verify compilation

**Why:** Catching lint errors, broken templates, and failing tests per-task is far cheaper than discovering them all at once during `/verify`. This reduces verification fix/retest cycles significantly.

**Common issues to catch early:**
- Missing imports in standalone component `imports` array
- Template binding errors (`strictTemplates` violations)
- Unused variables/imports after refactoring
- Missing `track` in `@for` loops (required in Angular 17+)
- Signals used without `.()` invocation in templates

