import { HttpClient } from '@angular/common/http';
import { TranslateLoader } from '@ngx-translate/core';
import { Observable, of } from 'rxjs';
import { catchError } from 'rxjs/operators';

/**
 * Custom translate loader that handles inline English strings
 * 
 * For English (default language):
 * - Returns empty object (English strings used as keys)
 * - No en.json file needed
 * 
 * For other languages:
 * - Loads translation files from assets/i18n/{lang}.json
 * - Falls back to English if translation not found
 */
export class CustomTranslateLoader implements TranslateLoader {
  constructor(private http: HttpClient) {}

  getTranslation(lang: string): Observable<any> {
    // For English, return empty object (strings are used as keys)
    if (lang === 'en') {
      return of({});
    }

    // For other languages, load from JSON file
    return this.http.get(`./assets/i18n/${lang}.json`).pipe(
      catchError(() => of({})) // Fallback to empty object if file not found
    );
  }
}

/**
 * Custom translate loader factory
 * 
 * @param http - HttpClient for loading translation files
 * @returns TranslateLoader instance
 */
export function createTranslateLoader(http: HttpClient): TranslateLoader {
  return new CustomTranslateLoader(http);
}


