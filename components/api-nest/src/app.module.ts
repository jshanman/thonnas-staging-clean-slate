import { Global, Module } from '@nestjs/common';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { CacheModule } from '@nestjs/cache-manager';
import { I18nModule, QueryResolver, AcceptLanguageResolver } from 'nestjs-i18n';
import { StaticI18nLoader } from './common/i18n/static-i18n-loader';

import { CommonModule } from './common/common.module';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { UsersModule } from './modules/tm-user/users.module';
import { ThonnasHealthModule } from './common/thonnas/health/thonnas-health.module';
import { TmMqttModule } from './modules/tm-mqtt/mqtt.module';
import { TmEventsSnsModule } from './modules/tm-events-sns/tm-events-sns.module';
import { ThonnasConfigService } from './common/thonnas/config';
import { resolveMongoMikroOptions } from './common/database/resolve-mongo-options';
import { TmEcommerceEntitlementsModule } from './modules/tm-ecommerce/tm-ecommerce-entitlements.module';
import {
  TM_ECOMMERCE_EVENT_CONSUMER,
  TM_ECOMMERCE_PROJECTION_ACTIVE,
  TM_ECOMMERCE_USER_ATTRIBUTES,
} from './modules/tm-ecommerce/entitlement-projection.tokens';
import { TM_USER_ATTRIBUTES_IMPL } from './modules/tm-user/tm-user.tokens';
import { THONNAS_CONTRACTS_EVENTS_CONSUMER } from './common/thonnas/thonnas-contracts.tokens';

// @intent [tm-ecommerce] A provider declared directly on AppModule is only visible to AppModule's own providers,
// never to a module AppModule imports (Nest does not share a parent's local providers downward) --
// TmEcommerceEntitlementsModule's EntitlementProjectionWiring needs these three tokens, so they are
// bound on a dedicated @Global() module instead of inline on AppModule (same pattern TmEventsSnsModule
// itself uses for THONNAS_CONTRACTS_EVENTS_CONSUMER).
@Global()
@Module({
  // @intent TM_USER_ATTRIBUTES_IMPL is exported by UsersModule, which is not itself @Global(), so
  // this module must import it directly to see the token; THONNAS_CONTRACTS_EVENTS_CONSUMER needs
  // no import here since TmEventsSnsModule is @Global().
  imports: [UsersModule],
  providers: [
    { provide: TM_ECOMMERCE_EVENT_CONSUMER, useExisting: THONNAS_CONTRACTS_EVENTS_CONSUMER },
    { provide: TM_ECOMMERCE_USER_ATTRIBUTES, useExisting: TM_USER_ATTRIBUTES_IMPL },
    { provide: TM_ECOMMERCE_PROJECTION_ACTIVE, useValue: true },
  ],
  exports: [TM_ECOMMERCE_EVENT_CONSUMER, TM_ECOMMERCE_USER_ATTRIBUTES, TM_ECOMMERCE_PROJECTION_ACTIVE],
})
class TmEcommerceEntitlementsBindingModule {}

@Module({
  imports: [
    // Thonnas contracts (ThonnasConfig, ThonnasLogger+Winston, etc.) before feature modules
    CommonModule,

    // Internationalization (auto-discovered from all modules at build time)
    I18nModule.forRoot({
      fallbackLanguage: 'en',
      loader: StaticI18nLoader,
      loaderOptions: {}, // Required by I18nOptions interface (StaticI18nLoader doesn't use it)
      resolvers: [
        { use: QueryResolver, options: ['lang'] },
        AcceptLanguageResolver,
      ],
    }),

    // Database
    MikroOrmModule.forRootAsync({
      // @intent Prefer DocumentToEcs THONNAS_DOCUMENT_* over compose DBT_MONGO_* on Fargate
      useFactory: (configService: ThonnasConfigService) => {
        const mongo = resolveMongoMikroOptions(configService);
        return {
          type: 'mongo' as const,
          clientUrl: mongo.clientUrl,
          user: mongo.user,
          password: mongo.password,
          authSource: mongo.authSource,
          dbName: mongo.dbName,
          ...(mongo.driverOptions ? { driverOptions: mongo.driverOptions } : {}),
          entities: ['dist/**/*.entity.js'],
          entitiesTs: ['src/**/*.entity.ts'],
          debug: configService.get<string>('runtime.environment', 'development') === 'development',
          discovery: {
            warnWhenNoEntities: false, // allow empty shell app with no entities
          },
        };
      },
      inject: [ThonnasConfigService],
    }),

    // Health (Thonnas adapter + /api/v1/health) — after MikroORM: HealthService injects MikroORM
    ThonnasHealthModule,

    // Application modules
    TmMqttModule,

    // Application modules
    TmEventsSnsModule,

    // Application modules
    // @intent [tm-user] user accounts, auth and attributes
    UsersModule,

    // Application modules
    // @intent [tm-ecommerce] Host binding for the entitlement projection (entitlement-projection.tokens.ts): the host project binds
    // TM_ECOMMERCE_EVENT_CONSUMER, TM_ECOMMERCE_USER_ATTRIBUTES and TM_ECOMMERCE_PROJECTION_ACTIVE; none of the three is
    // created inside tm-ecommerce itself. No other consumer writes the `commerce` attributes namespace, so the cut-over
    // switch is on by default.
    TmEcommerceEntitlementsBindingModule,
    TmEcommerceEntitlementsModule,

    // Redis Cache
    CacheModule.register({
      isGlobal: true,
      ttl: 3600, // 1 hour default TTL
    }),

  ],
  controllers: [AppController],
  providers: [
    AppService,
  ],
})
export class AppModule {}