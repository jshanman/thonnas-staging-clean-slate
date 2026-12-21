import { Module } from '@nestjs/common';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { CacheModule } from '@nestjs/cache-manager';
import { I18nModule, QueryResolver, AcceptLanguageResolver } from 'nestjs-i18n';
import { StaticI18nLoader } from './common/i18n/static-i18n-loader';

import { CommonModule } from './common/common.module';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { ThonnasHealthModule } from './common/thonnas/health/thonnas-health.module';
import { TmMqttModule } from './modules/tm-mqtt/mqtt.module';
import { UsersModule } from './modules/tm-user/users.module';
import { ThonnasConfigService } from './common/thonnas/config';
import { resolveMongoMikroOptions } from './common/database/resolve-mongo-options';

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
    UsersModule,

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