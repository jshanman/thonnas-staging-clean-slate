# web-angular: Task Review Checklist

Review the task file for Angular web application compliance: module placement, standalone components, inject() usage, Signals, OnPush, accessibility, and async pipe patterns.

**This review only fires when `web-angular` is in `components_affected`.**

**This review prompt is self-contained.** All rules and checklists are embedded here — do not reference external files.

---
## Module Ownership (CRITICAL)

Place new code/concepts **only** in the module that owns them. Prefer the matching installed or planned-for-install `tm-*` module. Do **not** alter unrelated modules (e.g. no online-user-count UI in `tm-user` / auth). If none owns it, create a **project-level (non-`tm-*`) module** and declare ownership + in/out-of-scope for future work.

- [ ] Code/concepts in the owning module (or new project-level module with declared scope)
- [ ] Unrelated modules untouched
- [ ] New modules document ownership / responsibilities

**CRITICAL if:** wrong-module placement; new module missing ownership declaration.

---

## Module Placement (MOST CRITICAL — L11)

**Every task targeting `web-angular` that implements a business use case MUST specify a path under `src/app/modules/`.**

- **Marketplace modules** (from `thonnas` CLI): `src/app/modules/tm-{module}/`
- **Local modules** (implemented directly): `src/app/modules/{module}/`
- **Component-level tasks** (application shell, config, environments, or new component scaffolding): paths at the component level

### Checks

- [ ] **Business use case tasks have paths under `src/app/modules/`**: Marketplace (`tm-*`) or local (no prefix)
- [ ] **`tm-*` prefix only for marketplace modules**: Local modules must NOT use the `tm-*` prefix
- [ ] **No business logic outside modules**: Tasks don't place business logic in `src/app/shared/`, `src/app/common/`, or root-level folders
- [ ] **Component-level tasks target the application shell**: Startup, config, framework setup, environment, build files, or new component scaffolding
- [ ] **Module name follows convention**: `tm-{name}` for marketplace, `{name}` for local (lowercase, hyphenated)
- [ ] **Standard folder structure**: Components in `components/`, services in `services/`, models in `models/`, routes in `routes/`

**Flag as CRITICAL if:**
- Business use case task places code outside `src/app/modules/`
- A local module incorrectly uses the `tm-*` prefix
- File path is missing or vague

---

## Standalone Components (CRITICAL)

All new Angular components MUST be standalone (no NgModules).

### Checks

- [ ] **`standalone: true`**: Every component task specifies standalone mode
- [ ] **No NgModule creation**: No task creates an NgModule for new features
- [ ] **Direct imports**: Standalone components import their dependencies directly

**Flag as CRITICAL if:**
- Any task creates an NgModule for new components
- Component tasks don't specify standalone mode

---

## Dependency Injection (CRITICAL)

Angular components and services MUST use `inject()` function, NOT constructor injection.

### Checks

- [ ] **`inject()` function**: Component/service tasks specify `inject()` for DI
- [ ] **No constructor injection**: Tasks don't reference constructor parameters for services
- [ ] **Type-safe injection**: Injection tokens are properly typed

**Flag as CRITICAL if:**
- Tasks use constructor injection for new components/services

**Flag as IMPORTANT if:**
- DI approach not explicitly specified

---

## Reactive State Management (CRITICAL)

### Signals

- [ ] **Signals for local state**: Component-level state uses Angular Signals
- [ ] **Computed signals**: Derived state uses `computed()` signals
- [ ] **Signal effects**: Side effects from state changes use `effect()`

### Async Pipe

- [ ] **`| async` in templates**: Observables are consumed via async pipe (no manual `.subscribe()` in templates)
- [ ] **No manual subscriptions**: Components don't manually subscribe/unsubscribe in lifecycle hooks

### Change Detection

- [ ] **`ChangeDetectionStrategy.OnPush`**: Every new component specifies OnPush
- [ ] **Immutable data patterns**: Data flows use immutable patterns for OnPush compatibility

**Flag as CRITICAL if:**
- Tasks don't specify OnPush change detection for new components
- Tasks use manual subscriptions instead of async pipe in templates

**Flag as IMPORTANT if:**
- Signal usage not specified for local state
- Change detection strategy not mentioned

---

## Accessibility (IMPORTANT)

Every UI component task MUST include accessibility considerations.

### Checks

- [ ] **ARIA attributes**: Interactive elements have appropriate ARIA labels, roles
- [ ] **Keyboard navigation**: All interactive elements reachable via Tab, Enter, Escape
- [ ] **Color + icon indicators**: Status is never indicated by color alone — includes icon or text
- [ ] **Screen reader support**: Dynamic content updates use `aria-live` regions
- [ ] **Focus management**: Modals/dialogs trap focus, restore focus on close

**Flag as IMPORTANT if:**
- Component tasks don't mention accessibility requirements
- Interactive elements lack ARIA specification

**Flag as NICE-TO-HAVE if:**
- Minor accessibility improvements possible (e.g., better aria-live usage)

---

## Form Handling (IMPORTANT)

If tasks involve forms:

- [ ] **Reactive forms**: Use `FormBuilder` with typed `FormGroup`
- [ ] **Inline validation**: Show errors per field (not just on submit)
- [ ] **Form state management**: Track dirty/pristine/touched states
- [ ] **Unsaved changes warning**: Navigation guard for pending changes

**Flag as IMPORTANT if:**
- Form tasks don't specify reactive forms approach
- No validation strategy specified

---

## API Communication (IMPORTANT)

- [ ] **Typed HTTP calls**: `HttpClient` calls return typed observables
- [ ] **Error handling**: Tasks specify how API errors display to user
- [ ] **Loading states**: Show loading indicator during API calls
- [ ] **Interceptors**: Auth token handling via interceptor (not manual header)

**Flag as IMPORTANT if:**
- HTTP tasks don't specify typed responses
- No error handling UX specified

---

## Performance (NICE-TO-HAVE)

- [ ] **Lazy loading**: Feature routes loaded on demand
- [ ] **Virtual scrolling**: Lists > 100 items use `cdk-virtual-scroll`
- [ ] **Bundle impact**: Large feature additions note expected bundle size

**Flag as NICE-TO-HAVE if:**
- Performance considerations missing for data-heavy components

---

## Feature Flag Integration (NICE-TO-HAVE)

- [ ] **New features behind flags**: User-facing features gated by feature flags
- [ ] **Flag name convention**: `{module}.{feature}.{variant}`
- [ ] **Fallback UI**: Graceful degradation when flag off

**Flag as NICE-TO-HAVE if:**
- New user-facing feature not gated by feature flag

---

## Findings Format

Report each finding as:

```markdown
### F-{number}: {Title}

**Severity:** CRITICAL | IMPORTANT | NICE-TO-HAVE
**Task:** {T-N.X}
**Description:** {what's wrong or missing}
**Recommendation:** {specific action to fix it}
```

