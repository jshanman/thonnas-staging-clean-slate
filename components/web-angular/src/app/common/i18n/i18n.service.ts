import { Injectable } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { Observable } from 'rxjs';

/**
 * I18n Service - Simplified wrapper around ngx-translate
 * 
 * Provides a clean API for internationalization with inline English strings.
 * English text is used as translation keys, eliminating the need for en.json.
 * 
 * Usage:
 * ```typescript
 * constructor(private i18n: I18nService) {}
 * 
 * // Simple translation
 * const text = this.i18n.t('Welcome!');
 * 
 * // With interpolation
 * const greeting = this.i18n.t('Hello, {{name}}!', { name: 'John' });
 * 
 * // Change language
 * this.i18n.setLanguage('es');
 * ```
 */
@Injectable({
  providedIn: 'root'
})
export class I18nService {
  constructor(private translateService: TranslateService) {
    // Set default language to English
    this.translateService.setDefaultLang('en');
    
    // Try to use browser language, fallback to English
    const browserLang = this.translateService.getBrowserLang();
    this.translateService.use(browserLang || 'en');
  }

  /**
   * Translate a string (synchronous)
   * 
   * @param key - English text to translate
   * @param params - Optional interpolation parameters
   * @returns Translated string, or original English if translation not found
   * 
   * @example
   * t('Welcome!') // Returns 'Welcome!' in English, 'Bienvenue!' in French
   * t('Hello, {{name}}!', { name: 'John' }) // Returns 'Hello, John!' with interpolation
   */
  t(key: string, params?: Record<string, any>): string {
    return this.translateService.instant(key, params);
  }

  /**
   * Translate a string (asynchronous)
   * 
   * @param key - English text to translate
   * @param params - Optional interpolation parameters
   * @returns Observable of translated string
   * 
   * @example
   * t$('Welcome!').subscribe(text => console.log(text));
   */
  t$(key: string, params?: Record<string, any>): Observable<string> {
    return this.translateService.get(key, params);
  }

  /**
   * Translate multiple strings at once
   * 
   * @param keys - Array of English strings to translate
   * @returns Object mapping keys to translated strings
   * 
   * @example
   * tMultiple(['Welcome!', 'Goodbye!'])
   * // Returns: { 'Welcome!': 'Welcome!', 'Goodbye!': 'Goodbye!' }
   */
  tMultiple(keys: string[]): Record<string, string> {
    const result: Record<string, string> = {};
    keys.forEach(key => {
      result[key] = this.t(key);
    });
    return result;
  }

  /**
   * Set the current language
   * 
   * @param lang - Language code (e.g., 'en', 'es', 'fr')
   * 
   * @example
   * setLanguage('es'); // Switch to Spanish
   */
  setLanguage(lang: string): void {
    this.translateService.use(lang);
  }

  /**
   * Get the current language code
   * 
   * @returns Current language code
   */
  getCurrentLanguage(): string {
    return this.translateService.currentLang;
  }

  /**
   * Get the default language code
   * 
   * @returns Default language code
   */
  getDefaultLanguage(): string {
    return this.translateService.defaultLang || 'en';
  }

  /**
   * Get available language codes
   * 
   * @returns Array of available language codes
   */
  getAvailableLanguages(): readonly string[] {
    return this.translateService.getLangs();
  }

  /**
   * Add available languages
   * 
   * @param langs - Array of language codes to add
   */
  addLanguages(langs: string[]): void {
    this.translateService.addLangs(langs);
  }

  /**
   * Observable that emits when language changes
   */
  get onLangChange$(): Observable<any> {
    return this.translateService.onLangChange;
  }
}

/**
 * Standalone translate function for use outside components
 * Must be called after I18nService is initialized
 * 
 * @param key - English text to translate
 * @param params - Optional interpolation parameters
 * @returns Translated string
 */
let i18nServiceInstance: I18nService | null = null;

export function setI18nServiceInstance(service: I18nService): void {
  i18nServiceInstance = service;
}

export function T(key: string, params?: Record<string, any>): string {
  if (!i18nServiceInstance) {
    console.warn('I18nService not initialized. Returning key as-is.');
    return key;
  }
  return i18nServiceInstance.t(key, params);
}


