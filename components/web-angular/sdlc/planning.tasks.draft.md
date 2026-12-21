# web-angular: Task Draft Guidance

When generating implementation tasks that involve the Angular web application, follow these Angular-specific patterns and conventions.

## Module Placement (MOST CRITICAL — L11)

**Every task targeting `web-angular` that implements a business use case MUST specify a path under `src/app/modules/`.**

- **Marketplace modules** (installed via `thonnas` CLI): path under `src/app/modules/tm-{module}/`
- **Local modules** (implemented directly, not from marketplace): path under `src/app/modules/{module}/`
- **Component-level tasks** (application shell, config, framework setup): path at the component level (e.g., `angular.json`, `src/environments/`, or new component scaffolding)

Tasks without explicit paths will be flagged during review.

### Standard Module Files

```
# Marketplace module (tm-* prefix)
web-angular/src/app/modules/tm-{module-name}/
├── components/ ...
├── services/ ...

# Local module (no prefix)
web-angular/src/app/modules/{module-name}/
├── components/
│   ├── {name}-list/
│   │   ├── {name}-list.component.ts      # Standalone component
│   │   ├── {name}-list.component.html
│   │   ├── {name}-list.component.scss
│   │   └── {name}-list.component.spec.ts
│   └── {name}-detail/
│       ├── {name}-detail.component.ts
│       ├── {name}-detail.component.html
│       ├── {name}-detail.component.scss
│       └── {name}-detail.component.spec.ts
├── services/
│   └── {name}.service.ts                 # API communication
├── models/
│   └── {name}.model.ts                   # TypeScript interfaces
├── routes/
│   └── {name}.routes.ts                  # Standalone routes
└── __tests__/
    └── {name}.service.spec.ts
```

## Angular Standalone Component Tasks (CRITICAL)

Every component task MUST specify:

- [ ] **`standalone: true`**: No NgModules for new components
- [ ] **`inject()` function**: Use `inject()` for dependency injection, NOT constructor injection
- [ ] **`ChangeDetectionStrategy.OnPush`**: Every new component uses OnPush
- [ ] **Signals**: Use Angular Signals for reactive state management
- [ ] **Async pipe**: Use `| async` for observables in templates — no manual `.subscribe()` in templates

### Component Task Template

```
Create {name} component at src/app/modules/{module}/components/{name}/{name}.component.ts
- Standalone: true
- ChangeDetection: OnPush
- Inject services via inject()
- Use Signals for local state
- Include loading, error, and empty states

(Use tm-{module} if from marketplace, {module} if local)
```

## Accessibility Tasks (REQUIRED)

Every UI component task MUST include accessibility requirements:

- [ ] **ARIA attributes**: Labels, roles, and descriptions for interactive elements
- [ ] **Keyboard navigation**: All interactive elements reachable via Tab, Enter, Escape
- [ ] **Color + icon indicators**: Never use color alone — include icon or text as secondary indicator
- [ ] **Screen reader support**: Meaningful alt text and aria-live regions
- [ ] **Focus management**: Proper focus trapping in modals, focus restoration on close

## Form Handling Tasks

- [ ] **Reactive forms**: Use `FormBuilder` with typed `FormGroup`
- [ ] **Inline validation**: Show validation errors per field, not just on submit
- [ ] **Form state**: Track dirty/pristine/touched states
- [ ] **Unsaved changes**: Warn on navigation with pending changes

## State Management Tasks

- [ ] **Local state**: Component-level Signals for UI state
- [ ] **Shared state**: Service-level Signals or BehaviorSubjects for cross-component state
- [ ] **Server state**: HTTP responses cached where appropriate (TTL-based)
- [ ] **No global store unless justified**: Prefer local/shared state over global

## API Communication Tasks

- [ ] **Typed HTTP calls**: All `HttpClient` calls return typed observables
- [ ] **Error handling**: Tasks specify how API errors are displayed to user
- [ ] **Loading states**: Show loading indicator during API calls
- [ ] **Interceptors**: Auth token attached automatically via interceptor

## Performance Tasks

- [ ] **Lazy loading**: Feature modules loaded on demand via router
- [ ] **Virtual scrolling**: Lists > 100 items use `cdk-virtual-scroll`
- [ ] **OnPush**: All new components use OnPush change detection
- [ ] **Bundle size**: Note expected bundle impact for large feature additions

## Feature Flag Tasks

- [ ] **New features behind flags**: User-facing features gated by feature flags
- [ ] **Flag name**: Follow `{module}.{feature}.{variant}` convention
- [ ] **Fallback UI**: Graceful degradation when flag is off
- [ ] **Loading state**: Skeleton/placeholder while flags load

## Testing Tasks

- [ ] **Component tests**: Test rendering, user interactions, and state changes
- [ ] **Service tests**: Test API communication with HttpClientTestingModule
- [ ] **Route tests**: Test lazy-loaded routes resolve correctly
- [ ] **Accessibility tests**: Include a11y checks in component tests

