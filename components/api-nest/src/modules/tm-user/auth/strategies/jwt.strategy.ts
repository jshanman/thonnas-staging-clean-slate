import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ThonnasConfigService } from '../../../../common/thonnas/config';
import { AuthService } from '../auth.service';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private readonly authService: AuthService,
    private readonly configService: ThonnasConfigService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.get<string>('tm-user.jwt.secret'),
    });
  }

  async validate(payload: any) {
    // Validate required JWT claims
    if (!payload.sub || !payload.email) {
      throw new UnauthorizedException('Invalid token payload - missing required claims');
    }

    // Validate roles claim exists and is an array
    if (!payload.roles || !Array.isArray(payload.roles)) {
      throw new UnauthorizedException('Invalid token payload - roles claim required');
    }

    // Return user object that will be attached to request.user
    // This data is used by guards (RolesGuard, OwnerGuard) for authorization
    return {
      userId: payload.sub,
      email: payload.email,
      roles: payload.roles, // Critical for RBAC - validated above
      // @intent Old tokens carry no claim, so they read as not verified
      emailVerified: payload.emailVerified === true,
    };
  }
}

