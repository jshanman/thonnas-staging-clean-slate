# Winston Transport Providers

This directory contains pluggable transport implementations for Winston logging.

## Overview

The logging system uses a **transport provider pattern** where each logging destination (console, file, CloudWatch, etc.) is implemented as a separate, self-contained module. This makes it easy to:

- Enable/disable transports via configuration
- Add new transports without modifying existing code
- Configure each transport independently
- Test transports in isolation

## Architecture

```
thonnas/logger/
├── transport.interface.ts      # Base interface for all transports
├── transport.factory.ts        # Factory that creates transports
├── logger.config.ts           # Main Winston configuration
└── transports/
    ├── console.transport.ts   # Console output
    ├── file.transport.ts      # File-based logging
    ├── cloudwatch.transport.ts # AWS CloudWatch Logs
    └── README.md              # This file
```

## Available Transports

### 1. Console Transport

**Purpose:** Logs to console with colorization and human-readable format

**Configuration:**
```json
{
  "logging": {
    "transports": {
      "console": {
        "enabled": true
      }
    }
  }
}
```

**Features:**
- Colorized output for better readability
- Human-friendly timestamp format
- Context-aware message formatting
- Enabled by default in all environments

### 2. File Transport

**Purpose:** Logs to rotating files on disk

**Configuration:**
```json
{
  "logging": {
    "transports": {
      "file": {
        "enabled": true,
        "directory": "logs",
        "maxSize": 10485760,
        "maxFiles": 10
      }
    }
  }
}
```

**Features:**
- Creates 3 separate log files:
  - `client-errors.log` - Filtered for ClientErrors context only
  - `application.log` - All application logs
  - `error.log` - All error-level logs
- Automatic file rotation when maxSize is reached
- Configurable retention (maxFiles)
- JSON format for easy parsing

### 3. CloudWatch Transport

**Purpose:** Sends logs to AWS CloudWatch Logs

**Prerequisites:**
```bash
npm install winston-cloudwatch
```

**Configuration:**
```json
{
  "logging": {
    "transports": {
      "cloudwatch": {
        "enabled": false,
        "logGroupName": "/app/logs",
        "logStreamName": null,
        "region": "us-east-1",
        "uploadRate": 2000,
        "clientErrorsOnly": true
      }
    }
  }
}
```

**Environment Variables:**
```bash
# AWS credentials (or use IAM role)
AWS_ACCESS_KEY_ID=your-access-key
AWS_SECRET_ACCESS_KEY=your-secret-key
```

**Features:**
- Optional client-errors-only filtering
- Automatic batching and upload
- JSON message format
- Uses AWS SDK credential chain
- Graceful fallback if package not installed

## Adding a New Transport

### Step 1: Create Transport Provider

Create a new file in `transports/` directory:

```typescript
// transports/datadog.transport.ts
import * as winston from 'winston';
import { ThonnasConfigService } from '../../thonnas/config';
import { TransportProvider } from './transport.interface';

export class DatadogTransportProvider implements TransportProvider {
  readonly name = 'datadog';

  isEnabled(configService: ThonnasConfigService): boolean {
    return configService.get<boolean>('logging.transports.datadog.enabled', false);
  }

  createTransports(configService: ThonnasConfigService): winston.transport {
    // Get configuration
    const apiKey = configService.get<string>('logging.transports.datadog.apiKey');
    const service = configService.get<string>('app.name');
    
    // Validate required config
    if (!apiKey) {
      throw new Error('Datadog API key is required');
    }

    // Create and return transport
    const DatadogTransport = require('datadog-winston');
    return new DatadogTransport({
      apiKey,
      service,
      // ... other Datadog options
    });
  }
}
```

### Step 2: Register in Factory

Add to `transport.factory.ts`:

```typescript
import { DatadogTransportProvider } from './transports/datadog.transport';

export class TransportFactory {
  private static readonly DEFAULT_PROVIDERS: TransportProvider[] = [
    new ConsoleTransportProvider(),
    new FileTransportProvider(),
    new CloudWatchTransportProvider(),
    new DatadogTransportProvider(), // Add here
  ];
}
```

### Step 3: Add Configuration

Update `config/default.json`:

```json
{
  "logging": {
    "transports": {
      "datadog": {
        "enabled": false,
        "apiKey": null,
        "hostname": "localhost",
        "service": "my-api"
      }
    }
  }
}
```

### Step 4: Document and Test

- Add documentation to this README
- Create unit tests for the transport
- Test with real Datadog instance

## Configuration Examples

### Development (Console + File)
```json
{
  "logging": {
    "level": "debug",
    "transports": {
      "console": { "enabled": true },
      "file": { "enabled": true },
      "cloudwatch": { "enabled": false }
    }
  }
}
```

### Production (File + CloudWatch)
```json
{
  "logging": {
    "level": "info",
    "transports": {
      "console": { "enabled": false },
      "file": { "enabled": true },
      "cloudwatch": {
        "enabled": true,
        "logGroupName": "/production/api",
        "region": "us-east-1"
      }
    }
  }
}
```

### Testing (Console Only)
```json
{
  "logging": {
    "level": "error",
    "transports": {
      "console": { "enabled": true },
      "file": { "enabled": false },
      "cloudwatch": { "enabled": false }
    }
  }
}
```

## Using Environment Variables

Override configuration via environment variables:

```bash
# Enable CloudWatch in production
LOGGING_TRANSPORTS_CLOUDWATCH_ENABLED=true
LOGGING_TRANSPORTS_CLOUDWATCH_LOGROUPNAME=/production/api
LOGGING_TRANSPORTS_CLOUDWATCH_REGION=us-west-2

# Change log level
LOGGING_LEVEL=debug

# Change file directory
LOGGING_TRANSPORTS_FILE_DIRECTORY=/var/log/myapp
```

See `config/custom-environment-variables.json` for full list of environment variables.

## Transport Provider Interface

```typescript
export interface TransportProvider {
  // Unique identifier for the transport
  readonly name: string;

  // Check if transport should be enabled
  isEnabled(configService: ThonnasConfigService): boolean;

  // Create Winston transport instance(s)
  createTransports(configService: ThonnasConfigService): winston.transport | winston.transport[];
}
```

### Key Points

1. **Single Responsibility:** Each transport handles one logging destination
2. **Configuration-Based:** Enable/disable via config, no code changes
3. **Self-Contained:** All transport logic in one file
4. **Graceful Degradation:** Failed transports don't crash the app
5. **Type-Safe:** Uses ThonnasConfigService for type-safe configuration access

## Testing Transports

Example unit test:

```typescript
import { ThonnasConfigService } from '../../thonnas/config';
import { CloudWatchTransportProvider } from './cloudwatch.transport';

describe('CloudWatchTransportProvider', () => {
  let provider: CloudWatchTransportProvider;
  let mockConfigService: jest.Mocked<ThonnasConfigService>;

  beforeEach(() => {
    mockConfigService = {
      get: jest.fn(),
    } as any;
    provider = new CloudWatchTransportProvider();
  });

  it('should be disabled by default', () => {
    mockConfigService.get.mockReturnValue(false);
    expect(provider.isEnabled(mockConfigService)).toBe(false);
  });

  it('should be enabled when configured', () => {
    mockConfigService.get.mockReturnValue(true);
    expect(provider.isEnabled(mockConfigService)).toBe(true);
  });

  it('should throw if winston-cloudwatch not installed', () => {
    mockConfigService.get.mockReturnValue(true);
    expect(() => provider.createTransports(mockConfigService)).toThrow();
  });
});
```

## Troubleshooting

### Transport Not Loading

Check the console output during app startup:
```
✓ Logger transport 'console' enabled
✓ Logger transport 'file' enabled
○ Logger transport 'cloudwatch' disabled
```

### CloudWatch Transport Fails

1. Ensure `winston-cloudwatch` is installed: `npm install winston-cloudwatch`
2. Verify AWS credentials are configured
3. Check IAM permissions for CloudWatch Logs
4. Verify log group exists in AWS

### No Logs Appearing

1. Check `logging.level` configuration
2. Verify at least one transport is enabled
3. Check file permissions for log directory
4. Review transport-specific configuration

## Best Practices

1. **Development:** Enable console + file transports
2. **Production:** Enable file + CloudWatch (or similar cloud service)
3. **Testing:** Enable console only with error level
4. **Client Errors:** Use `context: 'ClientErrors'` to separate from application errors
5. **Sensitive Data:** Never log passwords, tokens, or PII
6. **Performance:** Use appropriate log levels to avoid excessive logging
7. **Monitoring:** Set up alerts on error-level logs in production

## References

- [Winston Documentation](https://github.com/winstonjs/winston)
- [winston-cloudwatch](https://github.com/lazywithclass/winston-cloudwatch)
- [NestJS Winston Module](https://github.com/gremo/nest-winston)


