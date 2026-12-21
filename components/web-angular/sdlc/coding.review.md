# web-angular: Code Review Checklist

Review the implemented code for Angular web application compliance: module placement, standalone components, inject() usage, Signals, OnPush change detection, async pipe, and accessibility.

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

**Every business use case implementation MUST live under `src/app/modules/`.**

### Checks

- [ ] **Business logic in modules**: All business use case code is under `src/app/modules/` — marketplace (`tm-{name}/`) or local (`{name}/`)
- [ ] **`tm-*` prefix only for marketplace**: Local modules do NOT use the `tm-*` prefix
- [ ] **No business logic outside modules**: Code is NOT in `src/app/shared/`, `src/app/common/`, or root-level folders
- [ ] **Component-level code is actually component-level**: Only application shell work (environments, config, build files) lives outside modules
- [ ] **Standard folder structure**: Components in `components/`, services in `services/`, models in `models/`, routes in `routes/`

**Flag as CRITICAL if:**
- Business use case code placed outside `src/app/modules/`
- Local module incorrectly uses `tm-*` prefix
- Service or component placed in `src/app/shared/` instead of its module

### Module-Agnostic Shell Checks

- [ ] **Shell has no `tm-*` imports**: Files under `src/app/` outside
  `src/app/modules/` do not import `modules/tm-*` paths.
- [ ] **Only wiring file names modules**: `src/app/bootstrap/installed-modules.ts`
  is the only shell file that names installed module ids.
- [ ] **Routes via registry**: New module routes are contributed through
  `RouteRegistryService`, not hardcoded in shell route arrays.
- [ ] **Launcher via example UI catalog**: Shell launcher UI renders generic
  `ExampleUiCatalogEntry` data from `src/app/example-ui/` and does not name
  concrete modules.
- [ ] **No stale catalog scaffold**: Starter showcase catalog code is not named
  `ModuleCatalog*`, is not stored in `module-catalog.*` files, and is not
  exported from `common/services`.
- [ ] **Example UI is removable**: Showcase pages and launcher entries live under
  `example-ui/` and are documented as removable before production launch.
- [ ] **No internal cross-module imports**: Module pages may import another
  module only through that module's public barrel and only when the importing
  module declares the dependency.
- [ ] **Feature E2E is module-owned**: Playwright specs that test a module
  feature live under `src/app/modules/<module>/e2e/`; root `e2e/` contains only
  shell or intentional cross-module smoke tests.
- [ ] **Shell purity lint passed**: `npm run lint:shell` exits 0.
- [ ] **Module dependency lint passed**: `npm run lint:modules` exits 0.
- [ ] **Extraction validation run before publish**: `npm run validate:extractions`
  has been run before publishing or tagging module changes.

**Flag as CRITICAL if:**
- A new `tm-*` import appears in shell code outside `bootstrap/installed-modules.ts`
- A module page imports another module's internal file instead of its barrel
- Shell code hardcodes a module route, provider, or example UI entry
- Starter showcase catalog code is added under `common/services` instead of
  `src/app/example-ui`
- `lint:shell`, `lint:modules`, or `validate:extractions` fails without a
  documented external blocker.

---

## Standalone Components (CRITICAL)

**All new components MUST be standalone — no NgModules.**

### Checks

- [ ] **`standalone: true`**: Every new component has `standalone: true` in its decorator
- [ ] **No NgModule creation**: No new `@NgModule` classes for feature modules
- [ ] **Direct imports**: Standalone components import their dependencies directly in the `imports` array
- [ ] **Proper providers**: Services provided at appropriate scope (root or component)

**Flag as CRITICAL if:**
- New component missing `standalone: true`
- NgModule created for a new feature
- Component uses `declarations` instead of `imports`

---

## Dependency Injection (CRITICAL)

**Use `inject()` function — NOT constructor injection.**

### Checks

- [ ] **`inject()` used**: All new components and services use `inject()` for DI
- [ ] **No constructor injection**: No `constructor(private service: Service)` pattern in new code
- [ ] **Type-safe injection**: Injection tokens are properly typed

**Flag as CRITICAL if:**
- New component or service uses constructor injection
- `inject()` not used for service injection in new code

**Flag as IMPORTANT if:**
- Injection approach not consistent within a file

---

## Reactive State Management (CRITICAL)

### Signals

- [ ] **`signal()` for local state**: Component-local state uses Angular Signals
- [ ] **`computed()` for derived state**: Derived values use computed signals (not getter methods)
- [ ] **`effect()` for side effects**: State-dependent side effects use effect()
- [ ] **No manual state tracking**: No custom `subject.next()` for local component state

### Change Detection

- [ ] **`ChangeDetectionStrategy.OnPush`**: Every new component has OnPush change detection
- [ ] **Immutable patterns**: Data mutations don't bypass OnPush detection

### Async Pipe

- [ ] **`| async` in templates**: Observable values consumed via async pipe
- [ ] **No manual `.subscribe()`**: No manual subscription in template-consumed observables
- [ ] **No `ngOnDestroy` unsubscribe for template observables**: Async pipe handles cleanup

**Flag as CRITICAL if:**
- New component missing `ChangeDetectionStrategy.OnPush`
- Manual `.subscribe()` in component for template-displayed data
- Local state uses Subject/BehaviorSubject instead of Signal

**Flag as IMPORTANT if:**
- Derived state uses getter instead of `computed()`
- Effect used where computed would suffice

---

## Accessibility (IMPORTANT)

Every UI component MUST include accessibility features.

### Checks

- [ ] **ARIA attributes**: Interactive elements have appropriate `aria-label`, `role`, `aria-describedby`
- [ ] **Keyboard navigation**: All interactive elements reachable via Tab, activatable via Enter/Space
- [ ] **Color + icon indicators**: Status never indicated by color alone — includes icon or text label
- [ ] **Screen reader support**: Dynamic content updates use `aria-live` regions
- [ ] **Focus management**: Modals trap focus, focus restored on close
- [ ] **Alt text**: Images have meaningful `alt` attributes

**Flag as IMPORTANT if:**
- Interactive component missing ARIA attributes
- Status indicated by color only (no icon or text)
- Modal without focus trapping

**Flag as NICE-TO-HAVE if:**
- Minor accessibility improvements possible (better aria-live usage, improved focus order)

---

## Form Handling (IMPORTANT)

If code includes forms:

### Checks

- [ ] **Reactive forms**: `FormBuilder` with typed `FormGroup` used
- [ ] **Inline validation**: Errors shown per field (not just on submit)
- [ ] **Form state tracked**: dirty/pristine/touched states utilized
- [ ] **Unsaved changes guard**: Navigation guard for pending changes

**Flag as IMPORTANT if:**
- Template-driven forms used instead of reactive forms
- No inline validation for user inputs

---

## API Communication (IMPORTANT)

### Checks

- [ ] **Typed HTTP calls**: `HttpClient` returns typed observables
- [ ] **Error handling**: API errors display user-friendly messages
- [ ] **Loading states**: Loading indicators shown during API calls
- [ ] **Auth interceptor**: Token attached via interceptor (not manual headers)

**Flag as IMPORTANT if:**
- Untyped HTTP responses (`any` type)
- No error handling for API calls
- No loading indicator during async operations

---

## Performance (NICE-TO-HAVE)

### Checks

- [ ] **Lazy loading**: Feature routes use `loadComponent` for on-demand loading
- [ ] **Virtual scrolling**: Lists > 100 items use `cdk-virtual-scroll`
- [ ] **Track functions**: `@for` loops use `track` for efficient rendering

**Flag as NICE-TO-HAVE if:**
- Large route modules not lazy-loaded
- Long lists without virtual scrolling

---

## Findings Format

Report each finding as:

```markdown
### F-{number}: {Title}

**Severity:** CRITICAL | IMPORTANT | NICE-TO-HAVE
**File:** {path/to/file}
**Task:** {T-N.X}
**Description:** {what's wrong or missing}
**Recommendation:** {specific action to fix it}
```

