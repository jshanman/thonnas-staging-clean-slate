# Theme System Documentation

This directory contains the centralized theme system for the web application, aligned with the mobile app's Material Design colors.

## File Structure

```
theme/
├── _colors.scss      # Color palette (primary, secondary, error, etc.)
├── _variables.scss   # Design tokens (spacing, typography, etc.)
└── _theme.scss       # CSS variables and utility classes
```

## Quick Start

### Import Theme in Component

```scss
@import 'theme/colors';
@import 'theme/variables';

.my-component {
  // Use CSS variables for colors
  color: var(--color-primary);
  background: var(--color-background-light);
  
  // Use SCSS variables for spacing/sizing
  padding: $spacing-lg;
  border-radius: $border-radius-md;
  font-size: $font-size-base;
}
```

## Color Palette (Aligned with Mobile)

### Primary Colors (Material Blue)
- **Main:** `#2196F3` - `var(--color-primary)` or `$primary-500`
- **Variants:** 50, 100, 200, 300, 400, 500, 600, 700, 800, 900

### Secondary Colors (Material Teal)
- **Main:** `#03DAC6` - `var(--color-secondary)` or `$secondary-500`
- **Variants:** 50, 100, 200, 300, 400, 500, 600, 700, 800, 900

### Semantic Colors
- **Error:** `#B00020` - `var(--color-error)`
- **Success:** `#4CAF50` - `var(--color-success)`
- **Warning:** `#FF9800` - `var(--color-warning)`
- **Info:** `#03A9F4` - `var(--color-info)`

### Text Colors
- **Primary:** `var(--color-text-primary)` - #212121
- **Secondary:** `var(--color-text-secondary)` - #757575
- **Disabled:** `var(--color-text-disabled)` - #BDBDBD
- **Hint:** `var(--color-text-hint)` - #9E9E9E

## Design Tokens

### Spacing (8px base unit)
```scss
$spacing-xs: 4px;   // var(--spacing-xs)
$spacing-sm: 8px;   // var(--spacing-sm)
$spacing-md: 16px;  // var(--spacing-md)
$spacing-lg: 24px;  // var(--spacing-lg)
$spacing-xl: 32px;  // var(--spacing-xl)
$spacing-xxl: 48px; // var(--spacing-xxl)
```

### Border Radius
```scss
$border-radius-sm: 4px;    // Small elements
$border-radius-md: 8px;    // Default (buttons, inputs)
$border-radius-lg: 12px;   // Cards
$border-radius-xl: 16px;   // Large containers
$border-radius-full: 9999px; // Circular
```

### Typography
```scss
// Font Sizes
$font-size-xs: 0.75rem;   // 12px
$font-size-sm: 0.875rem;  // 14px
$font-size-base: 1rem;    // 16px
$font-size-lg: 1.125rem;  // 18px
$font-size-xl: 1.25rem;   // 20px
$font-size-2xl: 1.5rem;   // 24px
$font-size-3xl: 1.875rem; // 30px
$font-size-4xl: 2.25rem;  // 36px

// Font Weights
$font-weight-light: 300;
$font-weight-regular: 400;
$font-weight-medium: 500;
$font-weight-semibold: 600;
$font-weight-bold: 700;
```

### Elevation (Box Shadow)
```scss
$elevation-0: none;
$elevation-1: 0 2px 4px rgba(0, 0, 0, 0.1);
$elevation-2: 0 4px 8px rgba(0, 0, 0, 0.12);
$elevation-3: 0 8px 16px rgba(0, 0, 0, 0.15);
$elevation-4: 0 12px 24px rgba(0, 0, 0, 0.18);
$elevation-5: 0 16px 32px rgba(0, 0, 0, 0.20);
```

### Transitions
```scss
$transition-fast: 150ms ease-in-out;
$transition-base: 200ms ease-in-out;
$transition-slow: 300ms ease-in-out;
```

## Utility Classes

The theme system provides utility classes for quick color application:

```html
<!-- Text colors -->
<div class="text-primary">Primary text</div>
<div class="text-secondary">Secondary text</div>
<div class="text-error">Error text</div>
<div class="text-success">Success text</div>

<!-- Background colors -->
<div class="bg-primary">Primary background</div>
<div class="bg-secondary">Secondary background</div>
<div class="bg-error">Error background</div>
<div class="bg-success">Success background</div>
```

## Platform Alignment

### Web (SCSS)
```scss
.button {
  background: var(--color-primary);  // #2196F3
  padding: $spacing-md;              // 16px
  border-radius: $border-radius-md;  // 8px
}
```

### Mobile (Flutter)
```dart
Container(
  decoration: BoxDecoration(
    color: AppTheme.primaryColor,  // #2196F3
    borderRadius: BorderRadius.circular(8),
  ),
  padding: EdgeInsets.all(16),
)
```

Both platforms now use identical:
- ✅ Primary color: #2196F3
- ✅ Secondary color: #03DAC6
- ✅ Error color: #B00020
- ✅ Spacing: 16px standard
- ✅ Border radius: 8px default

## Responsive Design

Breakpoints are defined for consistent responsive behavior:

```scss
$breakpoint-xs: 0;
$breakpoint-sm: 576px;
$breakpoint-md: 768px;
$breakpoint-lg: 992px;
$breakpoint-xl: 1200px;
$breakpoint-xxl: 1400px;
```

### Usage Example
```scss
.component {
  padding: $spacing-xl;
  
  @media (max-width: $breakpoint-md) {
    padding: $spacing-md;
  }
  
  @media (max-width: $breakpoint-sm) {
    padding: $spacing-sm;
  }
}
```

## Best Practices

### ✅ Do
- Use CSS variables (`var(--color-primary)`) for colors that might change at runtime
- Use SCSS variables (`$spacing-lg`) for compile-time values
- Use semantic variable names instead of hardcoded values
- Follow the 8px spacing system
- Use the defined elevation levels for consistency

### ❌ Don't
- Hardcode color values in component files
- Create custom spacing values outside the system
- Mix pixel values with the spacing variables
- Use arbitrary border radius values

## Browser Support

- **CSS Variables:** All modern browsers (IE11 requires fallbacks)
- **SCSS:** Compiled to CSS, universal support

## Further Reading

- [Material Design Color System](https://material.io/design/color)
- [Material Design Spacing](https://material.io/design/layout/spacing-methods.html)
- [CSS Custom Properties](https://developer.mozilla.org/en-US/docs/Web/CSS/Using_CSS_custom_properties)


