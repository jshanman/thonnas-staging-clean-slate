# Strategy Implementation: comms.http.rest

**Component/Module:** api-nest  
**Strategy:** `comms.http.rest`  
**Category:** comms.http  
**Purpose:** RESTful HTTP API with NestJS controllers, decorators, validation, and OpenAPI documentation

---

## Implementation Approach

### Overview

Implements RESTful HTTP API using NestJS decorators and controllers. Follows REST principles with resource-based URLs, HTTP methods, status codes, and content negotiation. Includes automatic OpenAPI/Swagger documentation, DTO validation with class-validator, and standardized error responses.

### Technology Stack

- **@nestjs/common** - Controllers, decorators, HTTP utilities
- **@nestjs/swagger** - OpenAPI/Swagger documentation generation
- **class-validator** - DTO validation with decorators
- **class-transformer** - DTO transformation and serialization
- **NestJS Controllers** - Route handlers with decorators
- **Express/Fastify** - Underlying HTTP server (Express by default)

### Key Components

- **Controllers** (`*.controller.ts`) - Route handlers with `@Controller()` decorator
- **DTOs** (`dto/*.dto.ts`) - Request/response validation with class-validator
- **Guards** - Authentication and authorization (JwtAuthGuard, RolesGuard)
- **Interceptors** - Response transformation and logging
- **Exception Filters** - Global error handling
- **Swagger Decorators** - API documentation annotations

---

## Code Patterns

### Basic Usage

```typescript
import { Controller, Get, Post, Body, Param, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';

@ApiTags('users')
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  @ApiOperation({ summary: 'Get all users' })
  async findAll(): Promise<User[]> {
    return this.usersService.findAll();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get user by ID' })
  async findOne(@Param('id') id: string): Promise<User> {
    return this.usersService.findById(id);
  }

  @Post()
  @ApiOperation({ summary: 'Create user' })
  async create(@Body() createUserDto: CreateUserDto): Promise<User> {
    return this.usersService.create(createUserDto);
  }

  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Get('profile')
  @ApiOperation({ summary: 'Get current user profile' })
  async getProfile(@Request() req): Promise<User> {
    return req.user;
  }
}
```

### Advanced Patterns

**DTO Validation:**
```typescript
import { IsEmail, IsString, MinLength, IsOptional } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateUserDto {
  @ApiProperty({ example: 'user@example.com' })
  @IsEmail()
  email: string;

  @ApiProperty({ example: 'SecurePass123!', minLength: 8 })
  @IsString()
  @MinLength(8)
  password: string;

  @ApiPropertyOptional({ example: 'John' })
  @IsOptional()
  @IsString()
  firstName?: string;
}
```

**Error Handling:**
```typescript
import { NotFoundException, BadRequestException } from '@nestjs/common';

async findOne(id: string): Promise<User> {
  const user = await this.usersService.findById(id);
  if (!user) {
    throw new NotFoundException(`User with ID ${id} not found`);
  }
  return user;
}

async create(dto: CreateUserDto): Promise<User> {
  const existing = await this.usersService.findByEmail(dto.email);
  if (existing) {
    throw new BadRequestException('User with this email already exists');
  }
  return this.usersService.create(dto);
}
```

**Pagination:**
```typescript
@Get()
@ApiQuery({ name: 'page', required: false, type: Number })
@ApiQuery({ name: 'limit', required: false, type: Number })
async findAll(
  @Query('page') page: number = 1,
  @Query('limit') limit: number = 10,
): Promise<PaginatedResponse<User>> {
  return this.usersService.findAllPaginated(page, limit);
}
```

**Custom Response Interceptor:**
```typescript
@Injectable()
export class TransformInterceptor<T> implements NestInterceptor<T, Response<T>> {
  intercept(context: ExecutionContext, next: CallHandler): Observable<Response<T>> {
    return next.handle().pipe(
      map(data => ({
        success: true,
        data,
        timestamp: new Date().toISOString(),
      })),
    );
  }
}
```

---

## Configuration

### Required Settings

**main.ts (Application bootstrap):**
```typescript
import { ValidationPipe } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  
  // Global validation pipe
  app.useGlobalPipes(new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  }));
  
  // CORS configuration
  app.enableCors({
    origin: configService.get('cors.origin'),
    credentials: true,
  });
  
  // Swagger documentation
  const config = new DocumentBuilder()
    .setTitle('Thonnas API')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document);
  
  await app.listen(3000);
}
```

**Global Exception Filter:**
```typescript
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse();
    const request = ctx.getRequest();
    
    const status = exception instanceof HttpException
      ? exception.getStatus()
      : 500;
    
    response.status(status).json({
      statusCode: status,
      timestamp: new Date().toISOString(),
      path: request.url,
      message: exception.message || 'Internal server error',
    });
  }
}
```

### Environment Variables

- `PORT` - HTTP server port (default: 3000)
- `CORS_ORIGIN` - Allowed CORS origins (default: http://localhost:4200)
- `API_PREFIX` - Global API prefix (default: /api)
- `SWAGGER_ENABLED` - Enable Swagger docs (default: true in development)

---

## Best Practices

- ✅ **Use resource-based URLs** - `/users`, `/users/:id`, not `/getUser`
- ✅ **Validate all inputs** - Use class-validator DTOs for request validation
- ✅ **Return appropriate status codes** - 200 (OK), 201 (Created), 404 (Not Found), etc.
- ✅ **Document with Swagger** - Use `@Api*` decorators for OpenAPI generation
- ✅ **Handle errors consistently** - Use NestJS exception classes, global filters

---

## Common Pitfalls

### ❌ Missing DTO Validation

**Wrong:**
```typescript
@Post()
async create(@Body() data: any): Promise<User> {
  // No validation, accepts any data!
  return this.usersService.create(data);
}
```

**Correct:**
```typescript
@Post()
async create(@Body() createUserDto: CreateUserDto): Promise<User> {
  // DTO validated automatically by ValidationPipe
  return this.usersService.create(createUserDto);
}
```

### ❌ Not Using HTTP Status Codes

**Wrong:**
```typescript
@Post()
async create(@Body() dto: CreateUserDto): Promise<User> {
  return this.usersService.create(dto);
  // Returns 200 OK instead of 201 Created
}
```

**Correct:**
```typescript
@Post()
@HttpCode(201)
async create(@Body() dto: CreateUserDto): Promise<User> {
  return this.usersService.create(dto);
  // Returns 201 Created
}
```

---

## Testing Strategy

### Unit Tests

```typescript
describe('UsersController', () => {
  let controller: UsersController;
  let service: jest.Mocked<UsersService>;

  beforeEach(async () => {
    const mockService = {
      findAll: jest.fn(),
      findById: jest.fn(),
      create: jest.fn(),
    };

    const module = await Test.createTestingModule({
      controllers: [UsersController],
      providers: [
        { provide: UsersService, useValue: mockService },
      ],
    }).compile();

    controller = module.get<UsersController>(UsersController);
    service = module.get(UsersService);
  });

  it('should return all users', async () => {
    const mockUsers = [{ id: '1', email: 'test@example.com' }];
    service.findAll.mockResolvedValue(mockUsers);

    const result = await controller.findAll();

    expect(result).toEqual(mockUsers);
    expect(service.findAll).toHaveBeenCalled();
  });

  it('should throw NotFoundException when user not found', async () => {
    service.findById.mockResolvedValue(null);

    await expect(controller.findOne('999'))
      .rejects.toThrow(NotFoundException);
  });
});
```

### Integration Tests

Test full HTTP flow: start NestJS app → make HTTP requests → verify responses → check status codes → validate JSON schemas → test error handling.

---

## Security Considerations

- ✅ **Validate all inputs** - Use DTOs with class-validator to prevent injection
- ✅ **Use authentication guards** - Protect routes with JwtAuthGuard
- ✅ **Implement CORS properly** - Restrict origins in production
- ✅ **Rate limit endpoints** - Prevent brute force and DoS attacks
- ✅ **Sanitize error messages** - Don't expose stack traces in production

---

## Performance Optimization

- **Enable compression** - Use compression middleware for response gzip
- **Cache responses** - Use `@CacheInterceptor()` for cacheable endpoints
- **Pagination** - Always paginate list endpoints
- **Select specific fields** - Don't return entire entities when not needed
- **Use async/await** - Non-blocking I/O for all operations

---

## Related Strategies

- `auth.jwt` - JWT authentication for protected routes
- `config.env` - CORS and API configuration via ConfigService
- `observe.logging.structured` - Log HTTP requests and responses
- `observe.metrics.otel` - Track API request metrics

---

## See Also

- [api-nest.md](../api-nest.md) - Full component/module documentation
- [NestJS Controllers](https://docs.nestjs.com/controllers)
- [NestJS Validation](https://docs.nestjs.com/techniques/validation)
- [Swagger/OpenAPI](https://docs.nestjs.com/openapi/introduction)

---

