# Winston Logger Configuration

This directory contains a pluggable, configuration-driven logging system for the API.

## Architecture

```
logging/
├── logger.config.ts           # Main Winston configuration
├── transport.factory.ts       # Factory that creates transports
├── transports/
│   ├── transport.interface.ts # Base interface
│   ├── console.transport.ts   # Console logging
│   ├── file.transport.ts      # File logging
│   ├── cloudwatch.transport.ts # AWS CloudWatch
│   └── README.md              # Detailed transport docs
└── README.md                  # This file
```

## Key Features

✅ **Configuration-Driven** - No environment checks in code, all controlled via config  
✅ **Pluggable Transports** - Easy to add new logging destinations  
✅ **TmConfigService Integration** - Proper configuration management throughout  
✅ **Environment-Specific** - Different transports per environment  
✅ **Type-Safe** - Full TypeScript support  
✅ **Error Handling** - Graceful fallbacks if transports fail  

## Quick Start

### Enable/Disable Transports

Edit `config/{environment}.json`:

```json
{
  "logging": {
    "level": "info",
    "transports": {
      "console": { "enabled": true },
      "file": { "enabled": true },
      "cloudwatch": { "enabled": false }
    }
  }
}
```

### Or Use Environment Variables

```bash
LOG_LEVEL=info
LOG_CONSOLE_ENABLED=true
LOG_FILE_ENABLED=true
LOG_CLOUDWATCH_ENABLED=true
```

## Available Transports

| Transport | Purpose | Config Key |
|-----------|---------|------------|
| Console | Output to stdout/stderr | `logging.transports.console` |
| File | Write to rotating files | `logging.transports.file` |
| CloudWatch | AWS CloudWatch Logs | `logging.transports.cloudwatch` |

See [transports/README.md](./transports/README.md) for detailed configuration options.

## Environment Examples

### Development
- Console: ✅ Enabled
- File: ✅ Enabled
- CloudWatch: ❌ Disabled
- Log Level: `debug`

### Production
- Console: ❌ Disabled
- File: ✅ Enabled
- CloudWatch: ✅ Enabled
- Log Level: `info`

### Test
- Console: ✅ Enabled
- File: ❌ Disabled
- CloudWatch: ❌ Disabled
- Log Level: `error`

See `config/*.json.example` for complete examples.

## Adding a New Transport

1. **Create transport provider** in `transports/` implementing `TransportProvider`
2. **Register in factory** at `transport.factory.ts`
3. **Add configuration** in `config/default.json`
4. **Add env variables** in `config/custom-environment-variables.json`

See [transports/README.md](./transports/README.md) for step-by-step guide.

## Usage in Code

The logger is automatically configured via `WinstonModule` in `app.module.ts`:

```typescript
import { WINSTON_MODULE_NEST_PROVIDER } from 'nest-winston';

@Injectable()
export class MyService {
  constructor(
    @Inject(WINSTON_MODULE_NEST_PROVIDER)
    private readonly logger: Logger,
  ) {}

  doSomething() {
    this.logger.log('Something happened', 'MyService');
    this.logger.error('Error occurred', 'MyService');
    this.logger.debug('Debug info', 'MyService');
  }
}
```

### Client Error Logging

For client errors, use the special `ClientErrors` context:

```typescript
this.logger.error('Client error details', 'ClientErrors');
```

This will:
- Write to `logs/client-errors.log`
- Send to CloudWatch (if configured with `clientErrorsOnly: true`)
- Allow filtering and separate monitoring

## Configuration Reference

### Base Configuration

```json
{
  "logging": {
    "level": "info",  // debug, info, warn, error
    "transports": {
      // Transport configurations
    }
  }
}
```

### Console Transport

```json
{
  "console": {
    "enabled": true
  }
}
```

### File Transport

```json
{
  "file": {
    "enabled": true,
    "directory": "logs",
    "maxSize": 10485760,
    "maxFiles": 10
  }
}
```

### CloudWatch Transport

```json
{
  "cloudwatch": {
    "enabled": false,
    "logGroupName": "/app/logs",
    "region": "us-east-1",
    "uploadRate": 2000,
    "clientErrorsOnly": true
  }
}
```

## Environment Variables

All configuration can be overridden via environment variables:

```bash
# Log level
LOG_LEVEL=info

# Console
LOG_CONSOLE_ENABLED=true

# File
LOG_FILE_ENABLED=true
LOG_FILE_DIRECTORY=/var/log/app

# CloudWatch
LOG_CLOUDWATCH_ENABLED=true
LOG_CLOUDWATCH_GROUP_NAME=/production/api
LOG_CLOUDWATCH_REGION=us-east-1
```

See `config/custom-environment-variables.json` for complete list.

## Troubleshooting

### No Logs Appearing

1. Check log level: `LOG_LEVEL=debug`
2. Verify at least one transport is enabled
3. Check console output during startup for transport status
4. Review file permissions for log directory

### Transport Fails to Load

Check console output during startup:
```
✓ Logger transport 'console' enabled
✓ Logger transport 'file' enabled
✗ Failed to create transport 'cloudwatch': Package not installed
```

### CloudWatch Issues

1. Install package: `npm install winston-cloudwatch`
2. Configure AWS credentials
3. Verify IAM permissions
4. Check log group exists in AWS

## Design Principles

### 1. Configuration-Driven
**No environment checks in transport code.** Each environment's config file specifies which transports to enable.

❌ **Don't do this:**
```typescript
if (process.env.NODE_ENV === 'production') {
  // Enable CloudWatch
}
```

✅ **Do this:**
```json
// config/production.json
{
  "logging": {
    "transports": {
      "cloudwatch": { "enabled": true }
    }
  }
}
```

### 2. Separation of Concerns
Each transport is self-contained in its own file with no dependencies on other transports.

### 3. Fail Gracefully
If a transport fails to initialize, the system continues with remaining transports.

### 4. Type Safety
All configuration access goes through `TmConfigService` with proper TypeScript types.

## References

- **Transport Documentation:** [transports/README.md](./transports/README.md)
- **Configuration Guide:** [../../config/README.md](../../config/README.md)
- **Winston Docs:** https://github.com/winstonjs/winston
- **NestJS Winston:** https://github.com/gremo/nest-winston

## Related Documentation

- [Change Summary](../../../../prd/ai-change-summaries/2025-11-04-logger-transport-refactoring.md)
- [Configuration Management](../../config/README.md)


