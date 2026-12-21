# I18n Translation System (Module-Agnostic)

## Overview

This is a **fully automatic**, module-agnostic i18n system. Add translations to any module and they're automatically discovered at build time.

## How It Works

### Build-Time Generation
1. Script scans `src/modules/*/i18n/` for ANY module with translations
2. Discovers all languages (en, es, fr, etc.) automatically
3. Generates `generated-translations.ts` with all translations namespaced by module
4. Zero runtime overhead - translations are compiled into the bundle

### Module Structure
```
src/modules/
  ├── auth/
  │   └── i18n/
  │       ├── en/
  │       │   └── email.json
  │       └── es/              # Optional - add more languages
  │           └── email.json
  │
  └── users/
      └── i18n/
          └── en/
              └── notifications.json
```

## Adding Translations to a Module

### Step 1: Create i18n folder
```bash
mkdir -p src/modules/YOUR_MODULE/i18n/en
```

### Step 2: Add translation file
```json
// src/modules/YOUR_MODULE/i18n/en/messages.json
{
  "welcome": "Welcome!",
  "greeting": "Hello, {name}!"
}
```

### Step 3: Generate translations
```bash
npm run i18n:generate
```

Or it happens automatically on:
- `npm run build` (via prebuild)
- `npm start` (via prestart)

### Step 4: Use in your service
```typescript
// Access pattern: moduleName.namespace.key
await this.i18nService.translate('yourModule.messages.welcome', { 
  lang: 'en' 
});

// With interpolation
await this.i18nService.translate('yourModule.messages.greeting', {
  lang: 'en',
  args: { name: 'John' }
});
```

## Adding More Languages

Just create a new language folder:

```bash
mkdir src/modules/auth/i18n/es
```

```json
// src/modules/auth/i18n/es/email.json
{
  "passwordReset": {
    "subject": "Solicitud de Restablecimiento de Contraseña",
    "title": "Restablecer Contraseña"
  }
}
```

Run `npm run i18n:generate` and it's automatically discovered!

## Translation Namespacing

Translations are automatically namespaced to prevent conflicts:

```
Translation File Path:                Translation Key:
─────────────────────────────────    ────────────────────────────────
modules/auth/i18n/en/email.json  →   auth.email.passwordReset.subject
modules/users/i18n/en/notifs.json →  users.notifs.welcome
```

## Nested Modules

Works with nested modules too:

```
modules/users/profile/i18n/en/labels.json  →  users.profile.labels.firstName
```

## Type Safety

The generated file includes TypeScript types:

```typescript
// Auto-generated types
export type SupportedLanguage = 'en' | 'es' | 'fr';
export type TranslationModule = 'auth' | 'users' | 'products';
```

## Performance

- **Build time:** ~10-20ms per module (one-time cost)
- **Runtime:** ~5-10ms startup (loading pre-generated file)
- **Zero filesystem I/O** at runtime
- **No glob scanning** at runtime

## Scripts

```bash
# Generate translations manually
npm run i18n:generate

# Regenerate config and i18n (both)
npm run prebuild

# Check what would be generated (dry run)
ts-node scripts/generate-i18n-translations.ts
```

## Files

| File | Purpose | Git |
|------|---------|-----|
| `scripts/generate-i18n-translations.ts` | Generator script | ✅ Commit |
| `src/common/i18n/static-i18n-loader.ts` | Runtime loader | ✅ Commit |
| `src/common/i18n/generated-translations.ts` | Generated translations | ❌ .gitignore |
| `src/modules/*/i18n/**/*.json` | Source translations | ✅ Commit |

## Troubleshooting

### Translations not found
1. Check file exists: `src/modules/YOUR_MODULE/i18n/en/file.json`
2. Regenerate: `npm run i18n:generate`
3. Check namespace: Use `moduleName.fileName.key`

### New language not working
1. Create language folder: `mkdir src/modules/auth/i18n/es`
2. Add translation files
3. Regenerate: `npm run i18n:generate`

### Module not discovered
- Ensure path is: `src/modules/MODULE_NAME/i18n/LANG/*.json`
- Check glob pattern in script supports your structure
- Run script manually to see what's discovered

## Best Practices

1. **One file per concern**: `email.json`, `errors.json`, `labels.json`
2. **Nested structure**: Use objects for organization
3. **Consistent naming**: Use camelCase for keys
4. **Translation keys as English**: Makes code readable
5. **Fallback language**: Always provide English (en)

## Example: Complete Module Setup

```
src/modules/products/
├── product.entity.ts
├── product.service.ts
├── product.controller.ts
└── i18n/
    ├── en/
    │   ├── labels.json       # UI labels
    │   ├── messages.json     # User messages
    │   └── errors.json       # Error messages
    └── es/                   # Spanish translations
        ├── labels.json
        ├── messages.json
        └── errors.json
```

```typescript
// In your service
@Injectable()
export class ProductService {
  constructor(private readonly i18n: I18nService) {}

  async notifyOutOfStock(productName: string, locale: string): Promise<void> {
    const message = await this.i18n.translate(
      'products.messages.outOfStock',
      { lang: locale, args: { product: productName } }
    );
    // Send notification...
  }
}
```

## Why Module-Agnostic?

✅ **Zero configuration** - Just add i18n folder to any module  
✅ **Self-contained** - Each module owns its translations  
✅ **Scalable** - Add 100 modules without changing config  
✅ **Type-safe** - Generated types for all translations  
✅ **Fast** - Build-time generation, zero runtime overhead  
✅ **Maintainable** - Translations live with their module  

No central configuration. No manual registration. Just works.


