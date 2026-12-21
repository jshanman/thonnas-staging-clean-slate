# web-angular: Architecture Draft Guidance

When generating architecture designs that affect the Angular web application, follow these patterns and constraints.
## Module Ownership (CRITICAL)

Place new code/concepts **only** in the module that owns them. Prefer matching installed/planned `tm-*`. Do **not** dump custom needs into unrelated modules (e.g. online-user-count ∉ `tm-user`). If none owns it, plan a **project-level (non-`tm-*`) module** with ownership + in/out-of-scope declared.

- [ ] Owning module identified (or new project-level module with declared scope)
- [ ] Unrelated modules not used as dump sites

---

## Module & Component Structure (MANDATORY)

### Module Structure

Business logic lives in modules inside the component. **Marketplace modules** (from `thonnas` CLI) use a `tm-*` prefix. **Local modules** (project-specific business logic) have no prefix.

```
# Marketplace module (installed via thonnas CLI)
web-angular/src/app/modules/tm-{name}/

# Local module (project-specific, no tm- prefix)
web-angular/src/app/modules/{name}/

# Both share the same internal structure:
├── components/
│   ├── {name}-list/
│   │   ├── {name}-list.component.ts      # Standalone component
│   │   ├── {name}-list.component.html
│   │   └── {name}-list.component.spec.ts
│   └── {name}-detail/
│       ├── {name}-detail.component.ts
│       ├── {name}-detail.component.html
│       └── {name}-detail.component.spec.ts
├── services/
│   └── {name}.service.ts                 # API communication
├── models/
│   └── {name}.model.ts                   # TypeScript interfaces
├── routes/
│   └── {name}.routes.ts                  # Standalone routes
└── __tests__/
```

### Component-Level Structure

The component itself (application shell, config, lifecycle) lives outside modules:

```
web-angular/
├── src/
│   ├── app/
│   │   ├── app.component.ts     # Root component
│   │   ├── app.config.ts        # Application config
│   │   └── app.routes.ts        # Root routing
│   └── environments/            # Environment configs
├── angular.json
├── Dockerfile
├── thonnas-package.json
└── thonnas-config.json
```

## Architecture Patterns (CRITICAL)

- [ ] **Standalone components**: NO NgModules for new components — use `standalone: true`
- [ ] **`inject()` function**: Use `inject()` for dependency injection, NOT constructor injection
- [ ] **Signals for state**: Use Angular Signals for reactive state management
- [ ] **Async pipe in templates**: Use `| async` for observables — no manual subscriptions in templates
- [ ] **OnPush change detection**: All new components use `ChangeDetectionStrategy.OnPush`
- [ ] **Lazy loading**: Feature modules lazy-loaded via router
- [ ] **Cross-module via interfaces**: NO concrete imports between modules — interfaces only

## Strategy Implementation Patterns

When the design selects strategies implemented by `web-angular`:

| Strategy | web-angular Pattern |
|----------|-------------------|
| `comms.http.rest` | `HttpClient` with typed responses, interceptors for auth |
| `ui.angular` | Standalone components, signals, OnPush |
| `ui.reactive` | RxJS observables with async pipe |
| `ui.state-management.rxjs` | Signal-based stores or RxJS BehaviorSubjects |
| `config.feature-management` | GrowthBook SDK via `FeatureFlagService` |
| `observe.error-reporting.client` | Global error handler with structured reporting |

## Component Design Requirements

- [ ] **Loading states**: Every data-fetching component shows loading indicator
- [ ] **Error states**: Every component handles and displays errors gracefully
- [ ] **Empty states**: Collections show meaningful empty state message
- [ ] **Responsive design**: Mobile-first, works on 320px-4k screens
- [ ] **Accessibility**: ARIA labels, keyboard navigation, screen reader support

## Form Handling Requirements

- [ ] **Reactive forms**: Use `FormBuilder` with typed form groups
- [ ] **Validation feedback**: Inline validation messages, not just on submit
- [ ] **Form state preservation**: Unsaved changes warning on navigation

## API Communication Requirements

- [ ] **Typed HTTP calls**: All `HttpClient` calls return typed observables
- [ ] **Error interceptor**: Global HTTP error interceptor for consistent handling
- [ ] **Auth interceptor**: JWT token attached to requests automatically
- [ ] **Loading interceptor**: Global loading state tracked per request
- [ ] **Retry strategy**: Configurable retry for transient failures

## Performance Requirements

- [ ] **Lazy loading**: All feature modules loaded on demand via router
- [ ] **Virtual scrolling**: For lists exceeding 100 items, use `cdk-virtual-scroll`
- [ ] **Bundle analysis**: Track bundle size impact of new features
- [ ] **Image optimization**: Use `NgOptimizedImage` for images

## State Management

- [ ] **Local state**: Component-level signals for UI state
- [ ] **Shared state**: Service-level signals or BehaviorSubjects for cross-component state
- [ ] **Server state**: HTTP responses cached where appropriate (TTL-based)
- [ ] **No global store unless justified**: Prefer local/shared state over global state

## Feature Flag Integration

- [ ] **New features behind flags**: All new user-facing features gated by feature flags
- [ ] **Flag name convention**: `{module}.{feature}.{variant}` (e.g., `tm-accounts.profile-v2.enabled`)
- [ ] **Fallback UI**: UI must gracefully degrade when flag is off
- [ ] **Loading state**: Show skeleton/placeholder while flags load

## Internationalization

- [ ] **All user-facing strings**: Must use Angular i18n or translation service
- [ ] **No hardcoded strings**: In templates or component code
- [ ] **RTL support**: Consider right-to-left layout for future localization

