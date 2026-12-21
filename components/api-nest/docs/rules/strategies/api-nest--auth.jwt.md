# Strategy Implementation: auth.jwt

**Component/Module:** api-nest  
**Strategy:** `auth.jwt`  
**Category:** auth  
**Purpose:** JWT token validation and generation with refresh token support

---

## Implementation Approach

### Overview

Implements JWT authentication using Passport.js strategy with `@nestjs/jwt` for token generation/validation. Supports access and refresh tokens with separate secrets and expiration times. Integrates with NestJS guards for route protection.

### Technology Stack

- **@nestjs/jwt** - JWT token generation and validation
- **@nestjs/passport** - Passport.js integration for NestJS
- **passport-jwt** - Passport strategy for JWT authentication
- **bcrypt** - Password hashing (saltRounds: 12)
- **ConfigService** - Type-safe configuration access

### Key Components

- **JwtStrategy** (`strategies/jwt.strategy.ts`) - Passport strategy for JWT validation
- **JwtAuthGuard** (`guards/jwt-auth.guard.ts`) - Route protection guard
- **AuthService** (`auth.service.ts`) - Token generation and validation logic
- **JwtModule** (registered in `auth.module.ts`) - JWT module configuration

---

## Code Patterns

### Basic Usage

```typescript
// Protect route with JWT authentication
@Controller('profile')
export class ProfileController {
  @UseGuards(JwtAuthGuard)
  @Get()
  async getProfile(@Request() req) {
    // req.user contains { userId, email, roles }
    return req.user;
  }
}

// Generate tokens after login/register
const tokens = await this.authService.generateTokens(user);
// Returns: { accessToken: string, refreshToken: string }
```

### Advanced Patterns

**Token Generation with Custom Claims:**
```typescript
async generateTokens(user: User): Promise<{ accessToken: string; refreshToken: string }> {
  const payload = {
    sub: user._id.toString(),
    email: user.email,
    roles: user.roles, // Required for RBAC
  };

  const accessToken = this.jwtService.sign(payload);
  const refreshToken = this.jwtService.sign(payload, {
    secret: this.configService.get<string>('auth.jwt.refreshSecret'),
    expiresIn: this.configService.get<string>('auth.jwt.refreshExpiresIn'),
  });

  return { accessToken, refreshToken };
}
```

**JWT Strategy with Claim Validation:**
```typescript
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private readonly authService: AuthService,
    private readonly configService: ConfigService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.get<string>('auth.jwt.secret'),
    });
  }

  async validate(payload: any) {
    // Validate required claims
    if (!payload.sub || !payload.email) {
      throw new UnauthorizedException('Invalid token payload - missing required claims');
    }

    if (!payload.roles || !Array.isArray(payload.roles)) {
      throw new UnauthorizedException('Invalid token payload - roles claim required');
    }

    return {
      userId: payload.sub,
      email: payload.email,
      roles: payload.roles,
    };
  }
}
```

---

## Configuration

### Required Settings

**config/default.json:**
```json
{
  "auth": {
    "jwt": {
      "secret": "your-secret-key-change-in-production",
      "expiresIn": "15m",
      "refreshSecret": "your-refresh-secret-change-in-production",
      "refreshExpiresIn": "7d"
    }
  }
}
```

**Module Registration:**
```typescript
JwtModule.registerAsync({
  useFactory: (configService: ConfigService) => ({
    secret: configService.get<string>('auth.jwt.secret'),
    signOptions: { expiresIn: configService.get<string>('auth.jwt.expiresIn') },
  }),
  inject: [ConfigService],
})
```

### Environment Variables

- `JWT_SECRET` - Secret key for access tokens (min 32 characters recommended)
- `JWT_EXPIRES_IN` - Access token expiration (default: "15m")
- `JWT_REFRESH_SECRET` - Secret key for refresh tokens (must differ from JWT_SECRET)
- `JWT_REFRESH_EXPIRES_IN` - Refresh token expiration (default: "7d")

---

## Best Practices

- ✅ **Use separate secrets** - Access and refresh tokens must use different secrets
- ✅ **Short access token expiration** - Keep access tokens short-lived (15m) for security
- ✅ **Validate all claims** - Check sub, email, and roles in JWT strategy
- ✅ **Include roles in payload** - Enables RBAC without additional DB lookup
- ✅ **Never store sensitive data** - No passwords, tokens, or PII in JWT payload

---

## Common Pitfalls

### ❌ Using Same Secret for Access and Refresh Tokens

**Wrong:**
```typescript
const accessToken = this.jwtService.sign(payload);
const refreshToken = this.jwtService.sign(payload, {
  secret: this.configService.get('auth.jwt.secret'), // Same secret!
  expiresIn: '7d',
});
```

**Correct:**
```typescript
const accessToken = this.jwtService.sign(payload);
const refreshToken = this.jwtService.sign(payload, {
  secret: this.configService.get('auth.jwt.refreshSecret'), // Different secret
  expiresIn: '7d',
});
```

### ❌ Not Validating Required Claims

**Wrong:**
```typescript
async validate(payload: any) {
  return { userId: payload.sub }; // Missing email and roles validation
}
```

**Correct:**
```typescript
async validate(payload: any) {
  if (!payload.sub || !payload.email || !Array.isArray(payload.roles)) {
    throw new UnauthorizedException('Invalid token payload');
  }
  return { userId: payload.sub, email: payload.email, roles: payload.roles };
}
```

---

## Testing Strategy

### Unit Tests

```typescript
describe('AuthService - generateTokens', () => {
  it('should generate access and refresh tokens with correct expiration', async () => {
    const mockUser = { _id: new ObjectId(), email: 'test@example.com', roles: ['user'] };
    
    const tokens = await service.generateTokens(mockUser);
    
    expect(tokens.accessToken).toBeDefined();
    expect(tokens.refreshToken).toBeDefined();
    
    const accessPayload = jwtService.decode(tokens.accessToken);
    expect(accessPayload.sub).toBe(mockUser._id.toString());
    expect(accessPayload.email).toBe(mockUser.email);
    expect(accessPayload.roles).toEqual(['user']);
  });
});

describe('JwtStrategy', () => {
  it('should validate token and return user object', async () => {
    const payload = { sub: 'user-id', email: 'test@example.com', roles: ['user'] };
    
    const result = await strategy.validate(payload);
    
    expect(result).toEqual({
      userId: 'user-id',
      email: 'test@example.com',
      roles: ['user'],
    });
  });

  it('should throw UnauthorizedException for invalid payload', async () => {
    const invalidPayload = { sub: 'user-id' }; // Missing email and roles
    
    await expect(strategy.validate(invalidPayload))
      .rejects.toThrow(UnauthorizedException);
  });
});
```

### Integration Tests

Test JWT authentication flow end-to-end: register → login → access protected route → refresh token → logout. Verify tokens work across multiple requests and properly handle expiration.

---

## Security Considerations

- ✅ **Use strong secrets** - Minimum 32 characters, cryptographically random
- ✅ **Enable HTTPS only** - JWT tokens must be transmitted over HTTPS in production
- ✅ **Implement token refresh** - Rotate access tokens before expiration
- ✅ **Validate token signing method** - Prevent algorithm confusion attacks
- ✅ **Store refresh tokens securely** - Consider database storage for revocation capability

---

## Performance Optimization

- **Cache ConfigService values** - Avoid repeated config lookups in hot paths
- **Minimize JWT payload** - Only include essential claims (sub, email, roles)
- **Use async/await consistently** - Proper promise handling for token operations
- **Consider token caching** - Cache validated tokens with short TTL to reduce validation overhead

---

## Related Strategies

- `auth.session` - Alternative session-based authentication
- `comms.http.rest` - JWT tokens used in REST API authorization headers
- `config.env` - Configuration management for JWT secrets and expiration times

---

## See Also

- [api-nest.md](../api-nest.md) - Full component/module documentation
- [NestJS JWT Documentation](https://docs.nestjs.com/security/authentication)
- [Passport JWT Strategy](http://www.passportjs.org/packages/passport-jwt/)

---

