import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get(ConfigService);

  // nginx sits in front: trust one proxy hop so req.ip is the real client (used by rate limits).
  // The API port itself is bound to 127.0.0.1 in docker-compose, so the header can't be spoofed remotely.
  app.set('trust proxy', 1);
  // Security headers (nosniff, frame denial, referrer policy, HSTS over HTTPS, no X-Powered-By).
  // The API only returns JSON; the browser-facing Content-Security-Policy is set by nginx, and
  // it is off here so Swagger UI's inline scripts work.
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cookieParser());
  app.useBodyParser('json', { limit: '200kb' });
  app.setGlobalPrefix('api/v1');
  app.enableCors({ origin: config.getOrThrow<string>('WEB_ORIGIN'), credentials: true });
  app.enableShutdownHooks();

  if (config.get<boolean>('SWAGGER_ENABLED')) {
    const openApi = new DocumentBuilder()
      .setTitle('SupportDesk AI API')
      .setDescription(
        'Multi-tenant customer support and ticket management. Authenticate with POST /auth/login, ' +
          'then send the accessToken as a Bearer token. See docs/API.md for a walkthrough.',
      )
      .setVersion('1.0.0')
      .addBearerAuth()
      .build();
    // Swagger UI at /api/docs, raw spec at /api/docs-json
    SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, openApi));
  }

  const port = config.getOrThrow<number>('PORT');
  await app.listen(port, '0.0.0.0');
  Logger.log(`API listening on :${port}`, 'Bootstrap');
}

void bootstrap();
