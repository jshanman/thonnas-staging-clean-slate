# web-angular: Architecture Review Checklist

Review the `feature.design.md` for Angular web application architecture compliance.

**This review only fires when `web-angular` is in `components_affected`.**

---
## Module Ownership (CRITICAL)

Place new code/concepts **only** in the module that owns them. Prefer the matching installed or planned-for-install `tm-*` module. Do **not** alter unrelated modules (e.g. no online-user-count UI in `tm-user` / auth). If none owns it, create a **project-level (non-`tm-*`) module** and declare ownership + in/out-of-scope for future work.

- [ ] Code/concepts in the owning module (or new project-level module with declared scope)
- [ ] Unrelated modules untouched
- [ ] New modules document ownership / responsibilities

**CRITICAL if:** wrong-module placement; new module missing ownership declaration.

---

## Component Architecture (CRITICAL)

- [ ] All new components use `standalone: true` (no NgModules for new components)
- [ ] Components use `inject()` function for DI (not constructor injection)
- [ ] Signals used for reactive state management
- [ ] `ChangeDetectionStrategy.OnPush` specified for all new components
- [ ] Templates use `| async` pipe for observables (no manual subscriptions)

**Flag as CRITICAL if:**
- NgModules used for new components
- Constructor injection instead of `inject()`
- Default change detection strategy
- Manual subscription management in templates

## Module & Component Structure (CRITICAL)

### Module Placement

Business logic MUST live in modules under `src/app/modules/`. Marketplace modules use `tm-*` prefix, local modules have no prefix.

- [ ] Marketplace modules follow `web-angular/src/app/modules/tm-{name}/` structure
- [ ] Local modules follow `web-angular/src/app/modules/{name}/` structure
- [ ] `tm-*` prefix used ONLY for modules from the Thonnas marketplace — local modules must NOT use it
- [ ] Components, services, models, and routes organized in subfolders
- [ ] No cross-module concrete imports (interfaces only)
- [ ] Lazy loading via router for feature modules

### Component-Level Architecture

Component-level design (application shell, config, environments) lives outside modules.

- [ ] Root component, app config, root routing are separate from business modules
- [ ] If a new component is introduced, scaffolding is planned (`thonnas-package.json`, Dockerfile, docker-compose entry, `angular.json`)

**Flag as CRITICAL if:**
- Module structure doesn't follow conventions
- Local module incorrectly uses `tm-*` prefix
- Business logic placed at component level instead of in a module
- Cross-module concrete imports
- Eager loading of feature modules

## State Management (IMPORTANT)

- [ ] Local state: component-level signals
- [ ] Shared state: service-level signals or BehaviorSubjects
- [ ] Server state: HTTP responses cached where appropriate
- [ ] No unnecessary global state

**Flag as IMPORTANT if:**
- State strategy not defined for complex features
- Global store used without justification

## User Experience (IMPORTANT)

- [ ] Loading states specified for data-fetching components
- [ ] Error states designed with recovery actions
- [ ] Empty states for collections
- [ ] Responsive design (mobile-first)
- [ ] Accessibility: ARIA labels, keyboard navigation, screen reader support

**Flag as IMPORTANT if:**
- Loading/error states missing for user-facing features
- No responsive design consideration
- No accessibility plan

## API Communication (IMPORTANT)

- [ ] Typed `HttpClient` calls with response interfaces
- [ ] Auth interceptor for JWT token attachment
- [ ] Error interceptor for consistent error handling
- [ ] Retry strategy for transient failures

**Flag as IMPORTANT if:**
- Untyped HTTP calls
- No error handling strategy

## Feature Flags (IMPORTANT)

- [ ] New user-facing features gated by feature flags
- [ ] Flag naming follows convention: `{module}.{feature}.{variant}`
- [ ] Fallback UI defined when flag is off
- [ ] Loading state while flags are fetched

**Flag as IMPORTANT if:**
- User-facing features not behind feature flags
- No fallback UI

## Performance (NICE-TO-HAVE)

- [ ] Virtual scrolling for large lists (>100 items)
- [ ] Bundle size impact considered
- [ ] Image optimization with `NgOptimizedImage`
- [ ] Lazy loading for non-critical assets

**Flag as NICE-TO-HAVE if:**
- Performance optimizations not considered for data-heavy features

## Form Handling (NICE-TO-HAVE)

- [ ] Reactive forms with `FormBuilder`
- [ ] Inline validation feedback
- [ ] Unsaved changes warning on navigation

**Flag as NICE-TO-HAVE if:**
- Form UX not specified for form-heavy features

---

## Findings Format

Report each finding as:

```markdown
### F-{number}: {Title}

**Severity:** CRITICAL | IMPORTANT | NICE-TO-HAVE
**Section:** {which design doc section}
**Description:** {what's wrong or missing}
**Recommendation:** {specific action to fix it}
```

