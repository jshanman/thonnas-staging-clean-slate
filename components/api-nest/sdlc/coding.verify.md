# api-nest: Verification Checklist

Verify the NestJS backend API builds, passes tests, starts correctly, and serves healthy responses.

## Static checks

### Dependencies and Build

```bash
cd components/api-nest && npm install && npm run build
```

- [ ] `npm install` completes without errors
- [ ] `npm run build` (TypeScript compilation) produces no errors
- [ ] No circular dependency warnings in build output

### Linting

```bash
cd components/api-nest && npm run lint
```

- [ ] Linter reports zero errors (warnings acceptable)

### Unit Tests

```bash
cd components/api-nest && npm test
```

- [ ] All existing tests pass
- [ ] New tests added for new code (check coverage)
- [ ] No test timeouts or hanging tests

### Module-Specific Unit Tests

For each affected module, run scoped tests:

```bash
cd components/api-nest && npm test -- --testPathPattern=modules/{module-name}
```

- [ ] Module tests pass in isolation
- [ ] No cross-module test dependencies

## Runtime checks

### Docker Build and Startup

```bash
docker compose build api-nest
docker compose up -d api-nest
```

- [ ] Docker image builds successfully
- [ ] Container starts without crash loops
- [ ] Container logs show successful startup (no unhandled errors)

### Health Check

```bash
# Wait for startup
sleep 5
curl -f http://localhost:3000/api/v1/health
```

- [ ] Health endpoint returns 200 OK
- [ ] Response includes expected health check data

### Module-Specific Runtime Checks

For each installed feature module, verify its endpoints respond with expected status codes and payload schemas
(refer to the module's own documentation for sample requests).

- [ ] Module endpoints respond with expected status codes
- [ ] Response payloads match expected schema

## Troubleshooting

### Common Build Failures

| Error | Likely Cause | Fix |
|-------|-------------|-----|
| `Cannot find module` | Missing import or typo | Check import paths, run `npm install` |
| `Type error` | Interface mismatch | Check DTO/entity types match service signatures |
| `Circular dependency` | Module A imports Module B imports Module A | Use `forwardRef()` or restructure |

### Common Runtime Failures

| Error | Likely Cause | Fix |
|-------|-------------|-----|
| Container exits immediately | Missing env vars or DB connection | Check `.env` and `docker compose logs api-nest` |
| Health check 503 | Database not ready | Ensure the database service is healthy first |
| Connection refused | Port mismatch | Verify `API_NEST_PORT` in config |
| Auth endpoint 500 | Missing secrets | Check `thonnas-secrets.json` |

