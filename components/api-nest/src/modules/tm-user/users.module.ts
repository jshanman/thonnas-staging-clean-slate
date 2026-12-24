import { Module } from '@nestjs/common';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { PassportModule } from '@nestjs/passport';
import { JwtModule } from '@nestjs/jwt';
import { THONNAS_CONTRACTS_EVENTS_IMPL } from '@/common/thonnas/thonnas-contracts.tokens';
import {
  TM_USER_ATTRIBUTES_IMPL,
  TM_USER_EMAIL_IMPL,
  TM_USER_EVENTS_IMPL,
  TM_USER_LOGGER_IMPL,
  TM_USER_METRICS_IMPL,
} from './tm-user.tokens';
import { UsersService } from './users.service';
import { UsersController } from './users.controller';
import { User } from './user.entity';
import { UserAttributesService } from './user-attributes.service';
import { TmUserLoggerAdapter } from './adapters/tm-user-logger.adapter';
import { AuthService } from './auth/auth.service';
import { AuthEmailService } from './auth/auth-email.service';
import { EmailVerificationService } from './auth/email-verification.service';
import { AuthController } from './auth/auth.controller';
import { JwtStrategy } from './auth/strategies/jwt.strategy';
import { LocalStrategy } from './auth/strategies/local.strategy';
import { PasswordResetToken } from './auth/password-reset-token.entity';
import { LoginAttempt } from './auth/login-attempt.entity';
import { LoginThrottleService } from './auth/login-throttle.service';
import { ThonnasConfigService } from '../../common/thonnas/config';
import {
  THONNAS_CONTRACTS_EMAIL_IMPL,
  THONNAS_CONTRACTS_METRICS_IMPL,
} from '@/common/thonnas/thonnas-contracts.tokens';

// @intent Keep tm-user bound to portable contracts, not transport modules.
@Module({
  imports: [
    MikroOrmModule.forFeature([User, PasswordResetToken, LoginAttempt]),
    PassportModule.register({ defaultStrategy: 'local' }),
    JwtModule.registerAsync({
      useFactory: (configService: ThonnasConfigService) => ({
        secret: configService.get<string>('tm-user.jwt.secret'),
        signOptions: { expiresIn: configService.get<string>('tm-user.jwt.expiresIn') },
      }),
      inject: [ThonnasConfigService],
    }),
  ],
  providers: [
    UsersService,
    TmUserLoggerAdapter,
    {
      provide: TM_USER_LOGGER_IMPL,
      useExisting: TmUserLoggerAdapter,
    },
    {
      provide: TM_USER_EVENTS_IMPL,
      useExisting: THONNAS_CONTRACTS_EVENTS_IMPL,
    },
    {
      provide: TM_USER_METRICS_IMPL,
      useExisting: THONNAS_CONTRACTS_METRICS_IMPL,
    },
    {
      provide: TM_USER_EMAIL_IMPL,
      useExisting: THONNAS_CONTRACTS_EMAIL_IMPL,
    },
    {
      provide: TM_USER_ATTRIBUTES_IMPL,
      useClass: UserAttributesService,
    },
    AuthService,
    AuthEmailService,
    EmailVerificationService,
    LoginThrottleService,
    JwtStrategy,
    LocalStrategy,
  ],
  controllers: [UsersController, AuthController],
  // @intent Export AuthService so marketplace-identity can reuse the real register flow; export the attributes provider as a UserAttributesPort
  exports: [UsersService, AuthService, TM_USER_ATTRIBUTES_IMPL],
})
export class UsersModule {}

