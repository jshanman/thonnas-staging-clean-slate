# Web Component Internationalization (i18n)

A lightweight i18n system for Angular that allows developers to use English strings inline without maintaining a separate English translation file. Built as a wrapper around the battle-tested **ngx-translate** library.

## Features

✅ **Inline English Strings** - No English translation file needed  
✅ **Simple API** - Use `T()` function or `| t` pipe  
✅ **Type-Safe** - Full TypeScript support  
✅ **Battle-Tested** - Built on ngx-translate  
✅ **Interpolation Support** - Dynamic values in translations  
✅ **Automatic Fallback** - Falls back to English when translation missing  
✅ **Easy to Add Languages** - Just add JSON translation files  

## Quick Start

### In Templates (Recommended)

Use the `t` pipe for static or dynamic text:

```html
<!-- Simple text -->
<h1>{{ 'Welcome!' | t }}</h1>

<!-- With interpolation -->
<p>{{ 'Hello, {{name}}!' | t:{ name: user.name } }}</p>

<!-- In attributes -->
<input [placeholder]="'Enter your email' | t" />

<!-- Conditional text -->
<span>{{ (isLoading ? 'Loading...' : 'Submit') | t }}</span>
```

### In TypeScript

Use the `I18nService` for programmatic translations:

```typescript
import { I18nService } from '../../core/i18n';

export class MyComponent {
  constructor(private i18n: I18nService) {}

  getMessage(): string {
    // Simple translation
    return this.i18n.t('Welcome!');
  }

  getGreeting(name: string): string {
    // With interpolation
    return this.i18n.t('Hello, {{name}}!', { name });
  }
}
```

## Setup

### 1. Import TranslatePipe in Component

```typescript
import { TranslatePipe } from '../../core/i18n';

@Component({
  selector: 'app-my-component',
  standalone: true,
  imports: [CommonModule, TranslatePipe],
  templateUrl: './my-component.html'
})
export class MyComponent {}
```

### 2. Use in Templates

```html
<h1>{{ 'My Page Title' | t }}</h1>
<p>{{ 'Description text' | t }}</p>
```

That's it! The system is already configured in `app.config.ts`.

## Adding New Languages

### 1. Create Translation File

Create a new file in `web/src/assets/i18n/{lang}.json`:

```json
{
  "Welcome!": "¡Bienvenido!",
  "Hello, {{name}}!": "¡Hola, {{name}}!",
  "Email": "Correo Electrónico"
}
```

### 2. Add Language to Available Languages (Optional)

```typescript
constructor(private i18n: I18nService) {
  this.i18n.addLanguages(['en', 'es', 'fr']);
}
```

### 3. Switch Language

```typescript
this.i18n.setLanguage('es');
```

## Supported Languages

- **English (en)** - Default, inline in code (no file needed)
- **Spanish (es)** - Full translations in `es.json`

Add more by creating `{lang}.json` files!

## Translation File Format

The translation file maps English strings (keys) to translated strings (values):

```json
{
  "English text": "Translated text",
  "Text with {{variable}}": "Translated {{variable}} text"
}
```

**Important Notes:**
- Keys are the exact English strings used in code
- Interpolation variables must match exactly (e.g., `{{name}}`)
- Missing translations automatically fall back to English

## API Reference

### I18nService

#### `t(key: string, params?: object): string`
Translate a string synchronously (instant translation).

```typescript
this.i18n.t('Welcome!');
this.i18n.t('Hello, {{name}}!', { name: 'John' });
```

#### `t$(key: string, params?: object): Observable<string>`
Translate a string asynchronously (returns Observable).

```typescript
this.i18n.t$('Welcome!').subscribe(text => console.log(text));
```

#### `tMultiple(keys: string[]): Record<string, string>`
Translate multiple strings at once.

```typescript
const translations = this.i18n.tMultiple(['Welcome!', 'Goodbye!']);
// Returns: { 'Welcome!': 'Welcome!', 'Goodbye!': 'Goodbye!' }
```

#### `setLanguage(lang: string): void`
Change the current language.

```typescript
this.i18n.setLanguage('es'); // Switch to Spanish
```

#### `getCurrentLanguage(): string`
Get the current language code.

```typescript
const currentLang = this.i18n.getCurrentLanguage(); // 'en'
```

#### `getAvailableLanguages(): string[]`
Get list of available languages.

```typescript
const langs = this.i18n.getAvailableLanguages(); // ['en', 'es']
```

#### `onLangChange$: Observable<any>`
Observable that emits when language changes.

```typescript
this.i18n.onLangChange$.subscribe(event => {
  console.log('Language changed to:', event.lang);
});
```

### TranslatePipe

Use in templates to translate strings:

```html
<!-- Simple -->
{{ 'Text' | t }}

<!-- With params -->
{{ 'Hello, {{name}}!' | t:{ name: user.name } }}
```

## Examples

### Complete Component Example

**TypeScript:**
```typescript
import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { I18nService, TranslatePipe } from '../../core/i18n';

@Component({
  selector: 'app-profile',
  standalone: true,
  imports: [CommonModule, TranslatePipe],
  template: `
    <div class="profile">
      <h1>{{ 'User Profile' | t }}</h1>
      <p>{{ getUserGreeting() }}</p>
      <button (click)="switchLanguage()">
        {{ currentLanguage === 'en' ? 'Español' : 'English' }}
      </button>
    </div>
  `
})
export class ProfileComponent {
  currentLanguage = 'en';

  constructor(private i18n: I18nService) {
    this.currentLanguage = this.i18n.getCurrentLanguage();
  }

  getUserGreeting(): string {
    return this.i18n.t('Welcome, {{name}}!', { name: 'John' });
  }

  switchLanguage(): void {
    const newLang = this.currentLanguage === 'en' ? 'es' : 'en';
    this.i18n.setLanguage(newLang);
    this.currentLanguage = newLang;
  }
}
```

### Form Validation Messages

```html
<div *ngIf="form.get('email')?.errors?.['required']">
  {{ 'Email is required' | t }}
</div>
<div *ngIf="form.get('email')?.errors?.['email']">
  {{ 'Please enter a valid email' | t }}
</div>
```

### Dynamic Button Text

```html
<button [disabled]="isLoading">
  {{ (isLoading ? 'Saving...' : 'Save Changes') | t }}
</button>
```

### Pluralization (Manual)

For now, handle pluralization manually:

```typescript
getItemCount(count: number): string {
  if (count === 1) {
    return this.i18n.t('{{count}} item', { count });
  } else {
    return this.i18n.t('{{count}} items', { count });
  }
}
```

Translation file:
```json
{
  "{{count}} item": "{{count}} artículo",
  "{{count}} items": "{{count}} artículos"
}
```

## Best Practices

### ✅ DO

- **Use descriptive English strings**: `'Welcome to our app!'` not `'welcome_msg'`
- **Keep translations consistent**: Use same English string for same meaning
- **Use interpolation for dynamic values**: `'Hello, {{name}}!'`
- **Use the pipe in templates**: `{{ 'Text' | t }}`
- **Use the service in TypeScript**: `this.i18n.t('Text')`

### ❌ DON'T

- **Don't use translation keys**: Use actual English text
- **Don't forget to import TranslatePipe**: Import it in your component
- **Don't translate technical values**: IDs, codes, etc. stay the same
- **Don't nest interpolations**: Keep it simple

## Troubleshooting

### Translation Not Working

1. **Check pipe import**: Is `TranslatePipe` in component imports?
2. **Check syntax**: Use `| t` not `| translate`
3. **Check quotes**: Use proper quote matching

### Translation File Not Loading

1. **Check file location**: Should be in `web/src/assets/i18n/{lang}.json`
2. **Check JSON syntax**: Valid JSON with no trailing commas
3. **Check language code**: Must match exactly (e.g., 'es' not 'ES')

### Interpolation Not Working

1. **Check variable names**: Must match exactly in English and translations
2. **Check syntax**: Use `{{variable}}` not `{variable}` or `$variable`
3. **Check params object**: Pass correct object to pipe or function

## Migration Guide

### From Hard-Coded Strings

**Before:**
```html
<h1>Welcome!</h1>
<p>Hello, {{ userName }}!</p>
```

**After:**
```html
<h1>{{ 'Welcome!' | t }}</h1>
<p>{{ 'Hello, {{name}}!' | t:{ name: userName } }}</p>
```

### From Other i18n Libraries

If migrating from other libraries:

1. Replace translation keys with actual English strings
2. Replace pipes: `| translate` → `| t`
3. Update service calls: `translateService.instant()` → `i18n.t()`
4. Create translation files mapping English to other languages

## Architecture

### How It Works

1. **English as Keys**: English strings are used as translation keys
2. **ngx-translate Core**: Handles translation lookup and interpolation
3. **Custom Loader**: Returns empty object for English, loads files for other languages
4. **Automatic Fallback**: Missing translations return the English key (string)
5. **Simple Wrapper**: `I18nService` and `TranslatePipe` provide clean API

### Files

- `i18n.service.ts` - Main service with `t()` function
- `translate.pipe.ts` - Angular pipe for templates
- `custom-translate-loader.ts` - Custom loader for inline English
- `index.ts` - Barrel exports
- `README.md` - This file

### Dependencies

- `@ngx-translate/core` - Translation engine
- `@ngx-translate/http-loader` - HTTP loader for translation files

## Contributing

When adding new translatable strings:

1. Use clear, descriptive English in your code
2. Update translation files (es.json, etc.) with new strings
3. Test in multiple languages
4. Document any special translation requirements

## Future Enhancements

Potential future features:

- [ ] Automatic translation extraction tool
- [ ] Built-in pluralization support
- [ ] Gender-specific translations
- [ ] Translation coverage reports
- [ ] Hot-reload translations in development

## Support

For issues or questions:
1. Check this README
2. Review example implementations in `features/` components
3. Consult ngx-translate documentation for advanced features

---

**Built with ❤️ using ngx-translate**


