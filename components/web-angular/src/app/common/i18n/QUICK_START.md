# i18n Quick Start Guide

## 30-Second Setup

### 1. Import the Pipe
```typescript
import { TranslatePipe } from '../../core/i18n';

@Component({
  imports: [CommonModule, TranslatePipe]  // Add TranslatePipe here
})
```

### 2. Use in Templates
```html
{{ 'Welcome!' | t }}
```

**That's it!** 🎉

## Before & After Examples

### Example 1: Simple Text

**Before:**
```html
<h1>Welcome!</h1>
<p>Thank you for registering.</p>
```

**After:**
```html
<h1>{{ 'Welcome!' | t }}</h1>
<p>{{ 'Thank you for registering.' | t }}</p>
```

### Example 2: With Dynamic Values

**Before:**
```html
<p>Hello, {{ userName }}!</p>
```

**After:**
```html
<p>{{ 'Hello, {{name}}!' | t:{ name: userName } }}</p>
```

### Example 3: Form Labels

**Before:**
```html
<label for="email">Email</label>
<input id="email" placeholder="Enter your email" />
```

**After:**
```html
<label for="email">{{ 'Email' | t }}</label>
<input id="email" [placeholder]="'Enter your email' | t" />
```

### Example 4: Error Messages

**Before:**
```html
<div *ngIf="form.get('email')?.errors?.['required']">
  Email is required
</div>
```

**After:**
```html
<div *ngIf="form.get('email')?.errors?.['required']">
  {{ 'Email is required' | t }}
</div>
```

### Example 5: Button States

**Before:**
```html
<button>
  {{ isLoading ? 'Saving...' : 'Save' }}
</button>
```

**After:**
```html
<button>
  {{ (isLoading ? 'Saving...' : 'Save') | t }}
</button>
```

### Example 6: TypeScript Usage

**Before:**
```typescript
getWelcomeMessage(): string {
  return `Welcome, ${this.user.email}!`;
}
```

**After:**
```typescript
constructor(private i18n: I18nService) {}

getWelcomeMessage(): string {
  return this.i18n.t('Welcome, {{email}}!', { email: this.user.email });
}
```

## Adding a New Language

### 1. Create Translation File

Create `web/src/assets/i18n/fr.json`:

```json
{
  "Welcome!": "Bienvenue!",
  "Hello, {{name}}!": "Bonjour, {{name}}!",
  "Email": "E-mail",
  "Password": "Mot de passe"
}
```

### 2. Switch Language

```typescript
constructor(private i18n: I18nService) {
  this.i18n.setLanguage('fr');  // Switch to French
}
```

## Common Patterns

### Conditionals
```html
{{ (isVerified ? 'Verified' : 'Pending') | t }}
```

### Arrays
```html
<li *ngFor="let item of items">
  {{ item.label | t }}
</li>
```

### Tooltips
```html
<button [title]="'Click to submit' | t">
  {{ 'Submit' | t }}
</button>
```

### Alert Messages
```typescript
showSuccess() {
  alert(this.i18n.t('Changes saved successfully!'));
}
```

## What Happens?

1. **English (default)**: Returns the string as-is
   - `{{ 'Welcome!' | t }}` → "Welcome!"

2. **Spanish (with translation)**: Returns translated text
   - `{{ 'Welcome!' | t }}` → "¡Bienvenido!"

3. **Missing translation**: Falls back to English
   - `{{ 'New Feature' | t }}` → "New Feature" (even in Spanish)

## Tips

✅ **Write natural English** - "Welcome to our app!" not "welcome_msg"  
✅ **Use the pipe in templates** - Cleaner and automatic updates  
✅ **Keep strings consistent** - Same English = same translation  
✅ **Test in multiple languages** - Switch language to verify translations  

❌ **Don't use keys** - Not "auth.login.title", use "Sign In"  
❌ **Don't forget imports** - Must import TranslatePipe in component  
❌ **Don't translate IDs/codes** - Only user-facing text  

## Need Help?

- **Full docs**: See `README.md` in this directory
- **Examples**: Check any component in `features/` folder
- **Issues**: Most common issue is forgetting to import `TranslatePipe`

---

**Remember:** English is inline, other languages in JSON files! 🌍


