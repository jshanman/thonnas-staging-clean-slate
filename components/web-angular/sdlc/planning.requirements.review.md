# Web-Angular: Requirements Review Checklist

Review the feature.md for Angular web application considerations.

## Component Design (CRITICAL)

- [ ] UI components identified and scoped
- [ ] Component hierarchy considered
- [ ] Standalone component approach followed
- [ ] Reusable vs feature-specific components identified

**Flag as CRITICAL if:**
- UI features lack component breakdown
- Component boundaries unclear

## State Management (CRITICAL)

- [ ] State requirements identified (local vs shared)
- [ ] Data flow patterns specified
- [ ] Signal/Observable usage considered
- [ ] Form state management documented

**Flag as CRITICAL if:**
- Complex state features lack state strategy
- No data flow considerations

## User Experience (IMPORTANT)

- [ ] Loading states specified
- [ ] Error states designed
- [ ] Empty states considered
- [ ] Responsive design requirements documented

**Flag as IMPORTANT if:**
- User-facing features lack loading/error states
- No mobile responsiveness requirements

## Performance (IMPORTANT)

- [ ] Lazy loading requirements identified
- [ ] Bundle size considerations noted
- [ ] Virtual scrolling for large lists considered
- [ ] Caching strategy for API calls

**Flag as IMPORTANT if:**
- Large data features lack performance strategy
- No lazy loading for feature modules

## Accessibility (IMPORTANT)

- [ ] ARIA requirements identified
- [ ] Keyboard navigation considered
- [ ] Screen reader compatibility noted

**Flag as IMPORTANT if:**
- User input features lack accessibility requirements
- No keyboard navigation support

## Form Handling (NICE-TO-HAVE)

- [ ] Reactive forms vs template forms decision
- [ ] Validation feedback UX documented
- [ ] Auto-save requirements considered

**Flag as NICE-TO-HAVE if:**
- Form UX could be better specified

