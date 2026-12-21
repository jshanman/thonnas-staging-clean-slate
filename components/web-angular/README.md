# web-angular

This project was generated with [Angular CLI](https://github.com/angular/angular-cli) version 17.3.17.

## Install

From `components/web-angular`:

```bash
npm install
npm run config:generate
```

`config:generate` refreshes `src/environments/module-configs.ts` from `src/app/modules/**/thonnas-config.json` when present.

## Usage

Local development (serves at `http://localhost:4200/`):

```bash
npm start
```

Production build:

```bash
npm run build
```

## Testing

```bash
npm test
npm run test:scripts
npm run test:e2e
```

- **Unit:** Karma via `ng test` (see [Running unit tests](#running-unit-tests)).
- **E2E:** Playwright (`shell-smoke.spec.ts` by default); see [Running end-to-end tests](#running-end-to-end-tests).

## Development server

Run `ng serve` for a dev server. Navigate to `http://localhost:4200/`. The application will automatically reload if you change any of the source files.

## Code scaffolding

Run `ng generate component component-name` to generate a new component. You can also use `ng generate directive|pipe|service|class|guard|interface|enum|module`.

## Build

Run `ng build` to build the project. The build artifacts will be stored in the `dist/` directory.

## Running unit tests

Run `ng test` to execute the unit tests via [Karma](https://karma-runner.github.io).

## Running end-to-end tests

Run `npx playwright test` to execute the end-to-end tests with Playwright.

For error reporting E2E tests specifically:
```bash
npx playwright test e2e/error-reporting.spec.ts
```

## Feature Flags & A/B Testing

The web application includes a provider-agnostic feature flag and A/B testing system, currently implemented with GrowthBook.

### Quick Examples

**Feature Flag in Component:**
```typescript
@Inject('IFeatureFlagService') private featureFlags: IFeatureFlagService

ngOnInit(): void {
  const isEnabled = this.featureFlags.isEnabled('new-feature');
}
```

**Feature Flag in Template:**
```html
<div *appFeatureFlag="'premium-features'">
  Premium content here
</div>
```

**A/B Testing:**
```typescript
@Inject('IExperimentService') private experiments: IExperimentService

ngOnInit(): void {
  const variant = this.experiments.getVariation('button-color-test', 'blue');
}

onConversion(): void {
  this.experiments.trackConversion('purchase_completed', 99.99);
}
```

### Documentation

For complete documentation, see [Feature Flags README](src/app/shared/feature-flags/README.md).

### Key Features

- **Provider-Agnostic**: Abstraction layer allows swapping implementations
- **Type-Safe**: Full TypeScript support with interfaces
- **Declarative**: Use directives in templates for feature flags
- **A/B Testing**: Built-in experiment tracking and conversion analytics
- **Performance**: Caching, auto-refresh, and event batching
- **Offline Support**: Works offline with cached flags
- **User Targeting**: Feature flags based on user attributes

## Error Reporting

The web application includes automatic client-side error reporting for SRE monitoring.

### Features

- **Automatic Error Capture**: All unhandled errors and promise rejections
- **Privacy Protection**: Sensitive data automatically sanitized
- **Offline Support**: Errors queued when offline
- **Deduplication**: Prevents duplicate error reports
- **Production Only**: Error reporting only enabled in production

### Configuration

Error reporting is controlled by environment variables:

```typescript
// environment.prod.ts
export const environment = {
  production: true,
  version: '1.0.0',
  enableErrorReporting: true // Enabled in production
};
```

### Usage

See detailed documentation: [Error Reporting Guide](src/app/core/services/ERROR_REPORTING.md)

### Manual Error Reporting

```typescript
import { ErrorReportingService } from './core/services/error-reporting.service';

constructor(private errorReportingService: ErrorReportingService) {}

try {
  this.riskyOperation();
} catch (error) {
  this.errorReportingService.reportError(error as Error, {
    component: 'MyComponent',
    action: 'riskyOperation'
  });
}
```

### Error Boundaries

```html
<div *appErrorBoundary="errorTemplate">
  <app-dashboard></app-dashboard>
</div>

<ng-template #errorTemplate>
  <app-error-fallback
    [title]="'Dashboard Error'"
    (retry)="loadDashboard()">
  </app-error-fallback>
</ng-template>
```

### Testing Error Reporting

Unit tests:
```bash
ng test --include="**/error-reporting.service.spec.ts"
```

E2E tests:
```bash
npx playwright test e2e/error-reporting.spec.ts
```

## Wiring Examples

#### Input

```json
{
  "module": {
    "key": "example-ui",
    "route": "/example"
  }
}
```

#### Output

```typescript
registerModuleRoute({
  key: 'example-ui',
  path: 'example',
  loadChildren: () => import('./modules/example-ui/example-ui.module')
    .then((m) => m.ExampleUiModule),
});
```

## Unwiring Examples

#### Input

```json
{
  "module": {
    "key": "example-ui"
  }
}
```

#### Output

```typescript
unregisterModuleRoute('example-ui');
```

## Further help

To get more help on the Angular CLI use `ng help` or go check out the [Angular CLI Overview and Command Reference](https://angular.io/cli) page.

