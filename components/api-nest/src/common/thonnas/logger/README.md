# Thonnas logger contract (`common/thonnas/logger`)

Single module for:

1. **`ThonnasLoggerModule`** — `THONNAS_CONTRACTS_LOGGER_IMPL` (portable `ThonnasLogger` from `@thonnas/contracts`) via `NestThonnasLoggerAdapter` by default.
2. **Winston** — `WinstonModule.forRootAsync` registered here; structured app logging with pluggable **transports** (console **on by default**, file, and custom).

`AppModule` only imports `CommonModule`; do not register `WinstonModule` again in `app.module.ts`.

## Layout

```
thonnas/logger/
├── thonnas-logger.module.ts     # Contract + Winston
├── thonnas-logger.impl.ts      # Re-exports wiring (swap for noop for installers)
├── thonnas-logger.wiring.nest.ts
├── nest-thonnas-logger.adapter.ts
├── logger.config.ts
├── transport.factory.ts         # registerLoggerTransportProviders() for extra transports
└── transports/
    ├── console.transport.ts     # default enabled
    ├── file.transport.ts
    └── README.md
```

## Extra transports (before `NestFactory.create()`)

```typescript
import { registerLoggerTransportProviders } from '@/common/thonnas/logger/transport.factory';
import { MyTransportProvider } from './my-transport';

registerLoggerTransportProviders([new MyTransportProvider()]);
// then bootstrap Nest
```

Or add a `TransportProvider` to `TransportFactory.DEFAULT_PROVIDERS` in `transport.factory.ts`.

## Injecting Winston in services

```typescript
import { WINSTON_MODULE_NEST_PROVIDER } from 'nest-winston';
import { Inject, Injectable, Logger } from '@nestjs/common';

@Injectable()
export class MyService {
  constructor(
    @Inject(WINSTON_MODULE_NEST_PROVIDER)
    private readonly logger: Logger,
  ) {}
}
```

See [transports/README.md](./transports/README.md) for adding a `TransportProvider` implementation.

