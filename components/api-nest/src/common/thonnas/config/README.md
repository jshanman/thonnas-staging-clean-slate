# Thonnas config contract (`common/thonnas/config`)

`ThonnasConfigModule` wraps the [`config`](https://github.com/node-config/node-config) package. After `thonnas config resolve` writes `.env.<env>` at the component root and aggregation merges `config/`, inject `ThonnasConfigService` and read values with `get('namespace.key')`.

## Usage

```typescript
import { ThonnasConfigModule, ThonnasConfigService } from './common/thonnas/config';

@Module({
  imports: [
    // Prefer importing CommonModule (includes ThonnasContractsModule → ThonnasConfigModule)
    ThonnasConfigModule,
  ],
})
export class AppModule {}
```

Endpoint helpers for `*_ENDPOINTS` blobs:

- `parseComponentEndpoints(value)` — parse string or object into typed endpoint metadata
- `getPrimaryInternalEndpoint(endpoints)` — pick default or primary internal endpoint
- `collectTaggedOrigins(endpoints, tags)` — CORS allow-list strings from tagged external endpoints

```typescript
import { collectTaggedOrigins, parseComponentEndpoints } from './common/thonnas/config';

const endpoints = parseComponentEndpoints(config.get('infra.apiNest'));
const corsOrigins = collectTaggedOrigins(endpoints);
```

