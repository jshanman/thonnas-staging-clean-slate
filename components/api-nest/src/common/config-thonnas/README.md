# configThonnas (api-nest)

`ConfigThonnasModule` is a thin Nest wrapper around the [`config`](https://github.com/node-config/node-config) package. Once `thonnas config resolve` generates `.env` files for `api-nest`, every provider can inject `ConfigService` and read values via `configService.get('<namespace>.<key>')`. There are no generated TypeScript interfaces to maintain—adding a module config file plus running the aggregation hook is enough.

## Usage

```ts
import { Module } from '@nestjs/common';
import { ConfigThonnasModule, ConfigThonnasService } from './common/config-thonnas';

@Module({
  imports: [
    ConfigThonnasModule.forRoot(),
    // …
  ],
})
export class AppModule {}

// later (e.g., in a service)
@Injectable()
export class PaymentsService {
  constructor(private readonly configService: ConfigService) {}

  getApiKey(): string {
    return this.configService.get<string>('payments.apiKey');
  }
}
```

## Testing

Because `ConfigService` only exposes `get()`/`has()`, tests simply mock those functions:

```ts
const mockConfigService = {
  get: jest.fn((key: string) => {
    if (key === 'auth.jwt.secret') return 'unit-test-secret';
    return undefined;
  }),
  has: jest.fn(() => true),
} as unknown as jest.Mocked<ConfigService>;
```

## Key Points

- `ConfigService` is the single source of truth for env/config access inside `api-nest`.
- Every value should be read via `configService.get('<namespace>.<key>')` instead of touching `process.env`.
- Installing or updating modules requires only metadata changes (`thonnas-config.json`, `module.config.json`)—no TypeScript structs need to be synced.

## Endpoint helpers

Structured endpoint exports (`*_ENDPOINTS`) are materialised as JSON objects. Utility functions are available via `endpoint-helpers`:

- `parseComponentEndpoints(value)` – safely converts a string/object blob into typed endpoint metadata.
- `getPrimaryInternalEndpoint(endpoints)` – returns the best internal endpoint (default/primary role).
- `collectTaggedOrigins(endpoints, tags)` – gathers external origins for CORS allow-lists (defaults to the `cors` tag).

Example:

```ts
import { collectTaggedOrigins, parseComponentEndpoints } from './common/config-thonnas';

const endpoints = parseComponentEndpoints(config.get('infra.apiNest'));
const corsOrigins = collectTaggedOrigins(endpoints);
```

