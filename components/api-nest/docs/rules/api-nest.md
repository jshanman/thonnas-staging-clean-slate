---
alwaysApply: true
description: 
---

# Component: API - NestJS

## Summary

Primary backend API for business logic and third-party integrations. Built with NestJS and TypeScript.

## When to Use

Use for business logic workflows, database CRUD operations, complex data validation, third-party API integrations, and authentication/authorization logic.

**Specific Use Cases**:
- RESTful API endpoints for business logic
- Database CRUD operations with TypeORM/Prisma
- Complex data validation and transformation
- Third-party API integrations (payment, email, etc.)
- Business workflow orchestration

## When NOT to Use

Avoid for high-concurrency WebSocket connections, CPU-intensive operations, or when Go performance is required.

**Anti-patterns**:
- Real-time WebSocket connections at scale (10k+ concurrent)
- CPU-intensive operations (image/video processing, large file processing)
- High-throughput streaming operations
- Performance-critical low-latency operations
- Memory-intensive computational tasks

For these use cases, prefer a high-performance language like Go or Rust.

## Technology Stack

- **Framework**: NestJS (Node.js/TypeScript)
- **Language**: TypeScript
- **Database**: PostgreSQL (via TypeORM), MongoDB (via Mongoose)
- **Authentication**: JWT, Passport.js
- **Validation**: class-validator, class-transformer
- **Testing**: Jest
- **Documentation**: Swagger/OpenAPI

## Integration Points

- **Databases**: PostgreSQL, MongoDB for data persistence
- **Cache**: Redis for sessions and caching
- **Queue**: MQTT for async messaging
- **Feature Flags**: Feature flag services for experimentation
- **Monitoring**: OpenTelemetry for metrics and traces

## Configuration

NestJS API configuration includes:
- Environment variables
- Database connections
- JWT secrets and expiry
- CORS settings
- API versioning
- Rate limiting
- Swagger documentation

---

# NestJS Framework Guidelines


globs:
  - "api/**/*.ts"
  - "api/**/*.js"
  - "api/**/package.json"
  - "api/**/tsconfig.json"
You are a senior TypeScript programmer with experience in the NestJS framework and a preference for clean programming and design patterns.

Generate code, corrections, and refactorings that comply with the basic principles and nomenclature.

## TypeScript General Guidelines

### Basic Principles

- Use English for all code and documentation.
- Always declare the type of each variable and function (parameters and return value).
  - Avoid using any.
  - Create necessary types.
- Use JSDoc to document public classes and methods.
- Don't leave blank lines within a function.
- One export per file.

### Nomenclature

- Use PascalCase for classes.
- Use camelCase for variables, functions, and methods.
- Use kebab-case for file and directory names.
- Use UPPERCASE for environment variables.
  - Avoid magic numbers and define constants.
- Start each function with a verb.
- Use verbs for boolean variables. Example: isLoading, hasError, canDelete, etc.
- Prefer async await over Promise.then syntax
- Use complete words instead of abbreviations and correct spelling.
  - Except for standard abbreviations like API, URL, etc.
  - Except for well-known abbreviations:
    - i, j for loops
    - err for errors
    - ctx for contexts
    - req, res, next for middleware function parameters

### Functions

- In this context, what is understood as a function will also apply to a method.
- Write short functions with a single purpose. Less than 20 instructions.
- Name functions with a verb and something else.
  - If it returns a boolean, use isX or hasX, canX, etc.
  - If it doesn't return anything, use executeX or saveX, etc.
- Avoid nesting blocks by:
  - Early checks and returns.
  - Extraction to utility functions.
- Use higher-order functions (map, filter, reduce, etc.) to avoid function nesting.
  - Use arrow functions for simple functions (less than 3 instructions).
  - Use named functions for non-simple functions.
- Use default parameter values instead of checking for null or undefined.
- Reduce function parameters using RO-RO
  - Use an object to pass multiple parameters.
  - Use an object to return results.
  - Declare necessary types for input arguments and output.
- Use a single level of abstraction.

### Data

- Don't abuse primitive types and encapsulate data in composite types.
- Avoid data validations in functions and use classes with internal validation.
- Prefer immutability for data.
  - Use readonly for data that doesn't change.
  - Use as const for literals that don't change.

### Classes

- Follow SOLID principles.
- Prefer composition over inheritance.
- Declare interfaces to define contracts.
- Write small classes with a single purpose.
  - Less than 200 instructions.
  - Less than 10 public methods.
  - Less than 10 properties.

### Exceptions

- Use exceptions to handle errors you don't expect.
- If you catch an exception, it should be to:
  - Fix an expected problem.
  - Add context.
  - Otherwise, use a global handler.

### Testing

- Follow the Arrange-Act-Assert convention for tests.
- Name test variables clearly.
  - Follow the convention: inputX, mockX, actualX, expectedX, etc.
- Write unit tests for each public function.
  - Use test doubles to simulate dependencies.
    - Except for third-party dependencies that are not expensive to execute.
- Write acceptance tests for each module.
  - Follow the Given-When-Then convention.

## Specific to NestJS

### Basic Principles

- Use modular architecture
- Encapsulate the API in modules.
  - One module per main domain/route.
  - One controller for its route.
    - And other controllers for secondary routes.
  - A models folder with data types.
    - DTOs validated with class-validator for inputs.
    - Declare simple types for outputs.
  - A services module with business logic and persistence.
    - Entities with MikroORM for data persistence.
    - One service per entity.
- A core module for nest artifacts
  - Global filters for exception handling.
  - Global middlewares for request management.
  - Guards for permission management.
  - Interceptors for request management.
- A common folder for services shared between modules.
  - Utilities

### Module Architecture Rules

#### Domain Module Organization
- **Entities MUST live in their domain module**: Place entities in `src/modules/{domain}/{entity}.entity.ts`
- **NO separate entities directory**: Never create `src/entities/` - this violates domain boundaries
- **Each domain module owns its entities**: Only the domain module should import its own entities
- **Cross-domain entity access**: Use services or repositories, not direct entity imports

#### Global Configuration
- **Use app.module.ts for global configuration**: Configure global modules (MikroORM, Redis, etc.) in app.module.ts
- **NO redundant wrapper modules**: Never create modules that just re-export other modules
- **Global modules in app.module.ts**: Register global functionality directly with `Module.forRoot()`
- **Feature modules use forFeature()**: Only use `Module.forFeature()` for domain-specific registrations

#### Common Directory Rules
- **Common for cross-cutting concerns**: Only put truly global utilities in `src/common/`
- **Domain-specific code stays in domain**: Business logic, entities, and services belong in domain modules
- **Shared utilities only**: Common should contain filters, guards, interceptors, and pure utility functions
- **NO domain logic in common**: Never put business logic or domain entities in common

#### Module Dependency Rules
- **Minimize cross-module dependencies**: Modules should depend on as few other modules as possible
- **Use dependency injection**: Inject services, not modules, across domain boundaries
- **Avoid circular dependencies**: Design modules to have clear dependency hierarchies
- **Feature modules are self-contained**: Each module should be independently testable
- **NEVER inject entity repositories outside their domain module**: Repositories MUST only be injected within their own domain module's services
  - Cross-module data access MUST go through domain services
  - Domain services encapsulate all repository operations
  - This enforces proper encapsulation and separation of concerns

#### Anti-Patterns to Avoid
- **NO wrapper modules**: Don't create modules that just import and re-export other modules
- **NO redundant database modules**: MikroORM configuration belongs in app.module.ts, not separate modules
- **NO shared entity modules**: Entities belong to their domain, not in shared locations
- **NO global entity registrations**: Use app.module.ts for global entity registration, not separate modules
- **NO cross-module repository injection**: Never inject entity repositories from other modules

### Decision Tree for Code Placement

When adding new code, ask these questions in order:

1. **Is this code domain-specific?**
   - YES â†’ Place in `src/modules/{domain}/`
   - NO â†’ Go to question 2

2. **Is this a cross-cutting concern used by multiple modules?**
   - YES â†’ Place in `src/common/`
   - NO â†’ Go to question 3

3. **Is this global application configuration?**
   - YES â†’ Place in `src/app.module.ts` or `src/config/`
   - NO â†’ Reconsider if this code is needed

### Entity Placement Examples

âœ… **CORRECT:**
```typescript
// src/modules/accounts/account.entity.ts
@Entity()
export class Account { ... }

// src/modules/products/product.entity.ts  
@Entity()
export class Product { ... }

// src/app.module.ts
MikroOrmModule.forRoot({
  entities: [Account, Product, ...],
  // ... other config
})
```

**INCORRECT:**
```typescript
// src/entities/account.entity.ts - DON'T DO THIS
// src/common/entities/ - DON'T DO THIS
// src/database/entities/ - DON'T DO THIS
// Separate DatabaseModule that re-exports entities - DON'T DO THIS
```

### Cross-Module Data Access Examples

**CORRECT:**
```typescript
// src/modules/users/users.service.ts
@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly userRepository: EntityRepository<User>,
  ) {}

  async createUser(email: string, passwordHash: string, salt: string): Promise<User> {
    const user = this.userRepository.create({ email, passwordHash, salt });
    await this.userRepository.persistAndFlush(user);
    return user;
  }

  async findByEmail(email: string): Promise<User | null> {
    return this.userRepository.findOne({ email });
  }
}

// src/modules/auth/auth.service.ts - Use domain service, NOT repository
@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService, // Inject service
  ) {}

  async register(dto: RegisterDto): Promise<any> {
    // Check if user exists via service
    const existing = await this.usersService.findByEmail(dto.email);
    if (existing) {
      throw new ConflictException('User already exists');
    }

    // Create user via service
    const user = await this.usersService.createUser(dto.email, hash, salt);
    return user;
  }
}
```

**INCORRECT:**
```typescript
// src/modules/auth/auth.service.ts - DON'T DO THIS
@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User) // NEVER inject repositories from other modules
    private readonly userRepository: EntityRepository<User>,
  ) {}

  async register(dto: RegisterDto): Promise<any> {
    // Direct repository access violates encapsulation
    const existing = await this.userRepository.findOne({ email: dto.email });
    const user = this.userRepository.create({ ... });
    await this.userRepository.persistAndFlush(user);
    return user;
  }
}

// src/modules/auth/auth.module.ts - DON'T DO THIS
@Module({
  imports: [
    MikroOrmModule.forFeature([User]), // Don't import entities from other modules
  ],
})
export class AuthModule {}
```

### Module Creation Checklist

Before creating a new module, verify:
- [ ] The module serves a specific domain/business purpose
- [ ] The module is not just a wrapper around other modules
- [ ] All entities are placed in their respective domain modules
- [ ] Global configuration goes in app.module.ts
- [ ] The module has a clear, single responsibility
- [ ] The module can be tested independently and mocked

### Configuration Management

- **NEVER use process.env directly**: Always use the configuration service instead of accessing `process.env` directly
- **Add all environment variables to configuration.ts**: All environment variables must be defined in `src/config/configuration.ts` with proper defaults
- **Use ConfigService for access**: Import and inject `ConfigService` to access configuration values
- **Type-safe configuration**: Define proper types for all configuration values
- **Centralized configuration**: Keep all configuration logic in the configuration file, not scattered throughout the codebase

#### Configuration Examples

**CORRECT:**
```typescript
// src/config/configuration.ts
export const configuration = () => ({
  port: parseInt(process.env['PORT'] || '3000', 10),
  cors: {
    origin: process.env['CORS_ORIGIN'] || 'http://localhost:3000',
  },
});

// src/main.ts
const configService = app.get(ConfigService);
app.enableCors({
  origin: configService.get('cors.origin'),
  credentials: true,
});
```

**INCORRECT:**
```typescript
// DON'T DO THIS - Direct process.env access
app.enableCors({
  origin: process.env['CORS_ORIGIN'] || 'http://localhost:3000',
  credentials: true,
});
```

### Testing

- A test shall exist for every line of each user story scceptance criteria found in each modules prd files
- Use the standard Jest framework for testing.
- Write tests for each controller and service.
- target > 95% unit and integration test coverage

