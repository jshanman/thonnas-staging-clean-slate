# Strategy Implementation: observe.logging.structured

**Component/Module:** api-nest  
**Strategy:** `observe.logging.structured`  
**Category:** observe.logging  
**Purpose:** JSON structured logging with pluggable transports via Winston

---

## Implementation Approach

### Overview

Implements structured logging using `nest-winston` with pluggable transport system. Supports JSON and text formats with automatic discovery of transports from configuration. Provides console, file, and CloudWatch transports. Exception and rejection handling built-in.

### Technology Stack

- **nest-winston** - Winston integration for NestJS
- **winston** - Popular Node.js logging library
- **TransportFactory** - Pluggable transport discovery system
- **ConfigService** - Configuration-driven transport activation
- **JSON format** - Structured log output for machine parsing

### Key Components

- **logger.config.ts** (`src/common/thonnas/logger/logger.config.ts`) - Winston configuration factory
- **TransportFactory** (`src/common/thonnas/logger/transport.factory.ts`) - Transport registration and discovery
- **ConsoleTransport** (`src/common/thonnas/logger/transports/console.transport.ts`) - Console output (default on)
- **FileTransport** (`src/common/thonnas/logger/transports/file.transport.ts`) - File rotation
- **CloudWatchTransport** (optional; add via `TransportProvider` + `registerLoggerTransportProviders`) - AWS CloudWatch Logs
- **WinstonModule** (registered in `app.module.ts`) - Global logger module

---

## Code Patterns

### Basic Usage

```typescript
import { Logger } from '@nestjs/common';

@Injectable()
export class MyService {
  private readonly logger = new Logger(MyService.name);

  async someMethod() {
    this.logger.log('Operation started');
    this.logger.debug('Debug details', { userId: '123', action: 'create' });
    this.logger.warn('Warning message');
    this.logger.error('Error occurred', error.stack);
  }
}
```

### Advanced Patterns

**Structured Logging with Context:**
```typescript
this.logger.log('User registered', {
  userId: user._id.toString(),
  email: user.email,
  timestamp: new Date().toISOString(),
  metadata: {
    source: 'api',
    version: '1.0.0',
  },
});

// Output (JSON):
// {
//   "level": "info",
//   "message": "User registered",
//   "userId": "...",
//   "email": "...",
//   "timestamp": "...",
//   "metadata": {...}
// }
```

**Module-Specific Logger:**
```typescript
// Automatically includes module name in logs
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  // Logs will show: [AuthService] ...
}
```

**Error Logging with Stack Traces:**
```typescript
try {
  await riskyOperation();
} catch (error) {
  this.logger.error(
    'Operation failed',
    error.stack,
    {
      context: 'someMethod',
      userId: user.id,
      errorCode: error.code,
    },
  );
  throw error;
}
```

---

## Configuration

### Required Settings

**config/default.json:**
```json
{
  "logging": {
    "level": "info",
    "format": "json",
    "transports": {
      "console": {
        "enabled": true
      },
      "file": {
        "enabled": true,
        "directory": "logs",
        "maxSize": 10485760,
        "maxFiles": 10
      },
      "cloudwatch": {
        "enabled": false,
        "logGroupName": "/app/logs",
        "logStreamName": null,
        "region": "us-east-1"
      }
    }
  }
}
```

**Module Registration:**
```typescript
WinstonModule.forRootAsync({
  useFactory: (configService: ConfigService) => {
    const transportFactory = new TransportFactory();
    const transports = transportFactory.createTransports(configService);
    
    return {
      transports,
      exceptionHandlers: [
        new winston.transports.File({ filename: 'logs/exceptions.log' }),
      ],
      rejectionHandlers: [
        new winston.transports.File({ filename: 'logs/rejections.log' }),
      ],
    };
  },
  inject: [ConfigService],
})
```

### Environment Variables

- `LOG_LEVEL` - Logging level (debug, info, warn, error) (default: info)
- `LOG_CONSOLE_ENABLED` - Enable console logging (default: true)
- `LOG_FILE_ENABLED` - Enable file logging (default: true)
- `LOG_FILE_DIRECTORY` - Log file directory (default: logs)
- `LOG_CLOUDWATCH_ENABLED` - Enable CloudWatch logs (default: false)
- `LOG_CLOUDWATCH_GROUP_NAME` - CloudWatch log group

---

## Best Practices

- ✅ **Use structured context objects** - Include userId, requestId, and relevant metadata
- ✅ **Set appropriate log levels** - debug for dev, info for prod, error for critical
- ✅ **Include stack traces** - Always log error.stack for exceptions
- ✅ **Use module-specific loggers** - Pass class name to Logger constructor
- ✅ **Never log sensitive data** - Filter passwords, tokens, PII before logging

---

## Common Pitfalls

### ❌ Logging Sensitive Data

**Wrong:**
```typescript
this.logger.log('User login', {
  email: user.email,
  password: dto.password, // Never log passwords!
  jwt: token, // Never log tokens!
});
```

**Correct:**
```typescript
this.logger.log('User login', {
  userId: user._id.toString(),
  email: user.email.split('@')[1], // Log domain only if needed
  // No passwords or tokens
});
```

### ❌ Using console.log Instead of Logger

**Wrong:**
```typescript
console.log('User registered:', user); // Not structured, bypasses Winston
console.error('Error:', error); // Not captured by exception handlers
```

**Correct:**
```typescript
this.logger.log('User registered', { userId: user._id.toString() });
this.logger.error('Error occurred', error.stack, { context: 'register' });
```

---

## Testing Strategy

### Unit Tests

```typescript
describe('MyService Logging', () => {
  let service: MyService;
  let mockLogger: jest.Mocked<Logger>;

  beforeEach(() => {
    mockLogger = {
      log: jest.fn(),
      error: jest.fn(),
      warn: jest.fn(),
      debug: jest.fn(),
    } as any;

    service = new MyService();
    (service as any).logger = mockLogger;
  });

  it('should log operation start', async () => {
    await service.someMethod();

    expect(mockLogger.log).toHaveBeenCalledWith(
      'Operation started',
      expect.any(Object),
    );
  });

  it('should log errors with stack trace', async () => {
    const error = new Error('Test error');
    mockLogger.error.mockImplementation(() => {});

    await service.methodThatFails();

    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.any(String),
      error.stack,
      expect.any(Object),
    );
  });
});
```

### Integration Tests

Test log output: configure Winston → trigger operations → verify logs written to files → check JSON format → verify log rotation → test exception handlers.

---

## Security Considerations

- ✅ **Filter PII** - Never log passwords, tokens, SSNs, credit cards
- ✅ **Sanitize user input** - Escape special characters in log messages
- ✅ **Restrict log access** - Limit read permissions on log files
- ✅ **Rotate logs frequently** - Prevent log files from growing indefinitely
- ✅ **Audit sensitive operations** - Log authentication, authorization, data access

---

## Performance Optimization

- **Async logging** - Winston writes logs asynchronously by default
- **Log level filtering** - Set higher level in production (info, not debug)
- **File rotation** - Prevent disk fill with maxSize and maxFiles config
- **Lazy evaluation** - Don't compute expensive log data until needed
- **Buffer writes** - Winston buffers file writes for performance

---

## Related Strategies

- `config.env` - Logging configuration accessed via ConfigService
- `observe.metrics.otel` - Logs can trigger metrics (error counts)
- `observe.tracing.otel` - Logs include trace IDs for correlation
- `error-report` - Error logs feed into error reporting

---

## See Also

- [api-nest.md](../api-nest.md) - Full component/module documentation
- [Winston Documentation](https://github.com/winstonjs/winston)
- [nest-winston](https://github.com/gremo/nest-winston)
- [Logger README](../../src/common/thonnas/logger/README.md)

---

