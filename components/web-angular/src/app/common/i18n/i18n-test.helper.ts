import { TranslateModule, TranslateLoader } from '@ngx-translate/core';
import { importProvidersFrom } from '@angular/core';
import { Observable, of } from 'rxjs';

/**
 * Mock TranslateLoader for testing
 * Returns empty translations to avoid HTTP calls in tests
 */
export class TestTranslateLoader implements TranslateLoader {
  getTranslation(lang: string): Observable<any> {
    return of({});
  }
}

/**
 * Test helper for i18n components
 * 
 * Provides necessary i18n infrastructure for unit tests without requiring HTTP calls.
 * Uses TestTranslateLoader to avoid loading actual translation files during tests.
 * 
 * Usage in test files:
 * ```typescript
 * import { provideI18nTesting } from './path/to/i18n-test.helper';
 * 
 * TestBed.configureTestingModule({
 *   imports: [MyComponent],
 *   providers: [
 *     ...provideI18nTesting(),
 *     // other providers
 *   ]
 * });
 * ```
 */
export function provideI18nTesting() {
  return [
    importProvidersFrom(
      TranslateModule.forRoot({
        loader: {
          provide: TranslateLoader,
          useClass: TestTranslateLoader
        },
        defaultLanguage: 'en'
      })
    )
  ];
}


