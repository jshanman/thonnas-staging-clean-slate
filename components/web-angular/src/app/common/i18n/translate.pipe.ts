import { Pipe, PipeTransform } from '@angular/core';
import { I18nService } from './i18n.service';

/**
 * Translation Pipe - Simple wrapper for inline English translation
 * 
 * Usage in templates:
 * ```html
 * {{ 'Welcome!' | t }}
 * {{ 'Hello, {{name}}!' | t:{ name: user.name } }}
 * ```
 */
@Pipe({
  name: 't',
  standalone: true,
  pure: false // Must be impure to update when language changes
})
export class TranslatePipe implements PipeTransform {
  constructor(private i18nService: I18nService) {}

  transform(value: string, params?: Record<string, any>): string {
    return this.i18nService.t(value, params);
  }
}


