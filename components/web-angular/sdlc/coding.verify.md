# web-angular: Verification Checklist

Verify the Angular web application builds, passes tests, starts correctly, and renders properly.

## Static checks

### Dependencies and Build

```bash
cd components/web-angular && npm install && ng build
```

- [ ] `npm install` completes without errors
- [ ] `ng build` produces no compilation errors
- [ ] No missing module or template errors
- [ ] Build output size is reasonable (check for accidentally bundled dev dependencies)

### Linting

```bash
cd components/web-angular && npm run lint
```

- [ ] Linter reports zero errors

### Unit Tests

```bash
cd components/web-angular && npm test -- --watch=false --browsers=ChromeHeadless
```

- [ ] All existing tests pass
- [ ] New tests added for new components/services
- [ ] No test timeouts

### Module-Specific Unit Tests

For each affected module, verify module tests:

```bash
cd components/web-angular && ng test --include='src/app/modules/{module-name}/**/*.spec.ts' --watch=false --browsers=ChromeHeadless
```

- [ ] Module tests pass in isolation

## Runtime checks

### Docker Build and Startup

```bash
docker compose build web-angular
docker compose up -d web-angular
```

- [ ] Docker image builds successfully
- [ ] Container starts and serves content
- [ ] No JavaScript console errors on page load

### Accessibility and Rendering

```bash
# Wait for startup
sleep 5
curl -s http://localhost:4200 | head -20
```

- [ ] Page returns HTML content (not a blank page or error)
- [ ] Application shell renders correctly

### Module-Specific Runtime Checks

For each affected module, verify UI features:

**Auth module (`tm-auth`):**
- [ ] Login page renders at `/auth/login`
- [ ] Login form submits and redirects on success

**User module (`tm-accounts`):**
- [ ] Profile page renders when authenticated
- [ ] User data displays correctly

### E2E Tests (if configured)

```bash
cd components/web-angular && npx playwright test
```

- [ ] E2E test suite passes
- [ ] Critical user flows work end-to-end

## Troubleshooting

### Common Build Failures

| Error | Likely Cause | Fix |
|-------|-------------|-----|
| `Module not found` | Missing import in module | Check `imports` array in module decorator |
| `Template parse error` | Invalid template syntax | Check component template HTML |
| `No provider for X` | Missing DI registration | Add to module `providers` or `imports` |
| `Circular dependency` | Module import cycle | Use lazy loading or restructure imports |

### Common Runtime Failures

| Error | Likely Cause | Fix |
|-------|-------------|-----|
| Blank page | JavaScript error on init | Check browser console via `docker logs` |
| API calls fail (CORS) | API not running or wrong URL | Verify `API_NEST_HOST` in environment config |
| 404 on routes | Missing route config | Check `app.routes.ts` or lazy-loaded module routes |

