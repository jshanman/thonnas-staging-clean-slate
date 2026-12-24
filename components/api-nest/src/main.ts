// Import OpenTelemetry instrumentation BEFORE anything else
import './instrumentation';

import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter';
import { ThonnasConfigService } from './common/thonnas/config';

// @intent Normalize Thonnas `cors.allowedOrigins` (env) and legacy `cors.origin` into URL strings for CORS
function normalizeCorsOriginList(raw: string | string[] | undefined): string[] {
  if (raw == null) {
    return [];
  }
  if (Array.isArray(raw)) {
    return raw.map((s) => String(s).trim()).filter(Boolean);
  }
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

// @intent Prefer `cors.allowedOrigins` from thonnas-config env mapping; fall back to `cors.origin` when unset or empty
function parseCorsAllowedOrigins(thonnasConfig: ThonnasConfigService): string[] {
  if (thonnasConfig.has('cors.allowedOrigins')) {
    const primary = normalizeCorsOriginList(
      thonnasConfig.get<string | string[]>('cors.allowedOrigins'),
    );
    if (primary.length > 0) {
      return primary;
    }
  }
  return normalizeCorsOriginList(
    thonnasConfig.get<string | string[]>('cors.origin', []),
  );
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // Enable graceful shutdown hooks
  // This allows OnApplicationShutdown lifecycle hooks to fire on SIGTERM/SIGINT
  // REQUIRED for ClientErrorsService to complete pending error log writes before shutdown
  app.enableShutdownHooks();

  // Get configuration service
  const thonnasConfig = app.get(ThonnasConfigService);

  // Global exception filter
  app.useGlobalFilters(new GlobalExceptionFilter());

  // Global validation pipe
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // CORS configuration — `thonnas-config.json` maps infra/env to `cors.allowedOrigins` (comma-separated); legacy `cors.origin` still supported
  const allowedOrigins = parseCorsAllowedOrigins(thonnasConfig);

  app.enableCors({
    origin: (origin, callback) => {
      // Allow requests with no origin (like mobile apps or Postman)
      if (!origin) {
        return callback(null, true);
      }
      
      // Check if the requesting origin is in the allowed list
      if (allowedOrigins.includes(origin)) {
        return callback(null, origin);
      }
      
      // Origin not allowed
      return callback(new Error('Not allowed by CORS'));
    },
    methods: thonnasConfig.get<string>(
      'cors.methods',
      'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
    ),
    allowedHeaders: thonnasConfig.get<string>(
      'cors.allowedHeaders',
      'Content-Type,Authorization,Accept',
    ),
    credentials: true,
  });

  // @todo this is a security risk. We should not be exposing the API documentation to the world. Fix this with an admin auth guard.
  // that uses a secret key to access the API documentation. the key should be stored in the ENV.local file.
  // Swagger documentation
  const config = new DocumentBuilder()
    .setTitle('Thonnas API')
    .setDescription('API for Thonnas monolith repository')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document);

  // @intent Use runtime.port (PORT / infra) as single source for HTTP listen port
  const port = thonnasConfig.get<number>('runtime.port', 3000);
  await app.listen(port);
  
  console.log(`Application is running on: http://localhost:${port}`);
  console.log(`Swagger documentation: http://localhost:${port}/api/docs`);
}
bootstrap();

