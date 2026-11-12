import { RequestMethod } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import fastifyCookie from '@fastify/cookie';
import fastifyHelmet from '@fastify/helmet';
import { Logger } from 'nestjs-pino';
import { ZodValidationPipe } from 'nestjs-zod';

import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { SAMAIL_VERSION } from './common/version';
import type { AppConfig } from './config/env';
import { ConfiguredIoAdapter } from './webmail/mail-io.adapter';

/**
 * Builds the Nest application without listening. Exported separately so tests
 * exercise exactly the same pipeline (prefix, filters, CORS, docs) as production.
 */
export async function createApp(config: AppConfig): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.register(config),
    new FastifyAdapter({ trustProxy: config.http.trustProxy, bodyLimit: 1_048_576 }),
    { bufferLogs: true },
  );

  await app.register(fastifyCookie as unknown as Parameters<NestFastifyApplication['register']>[0]);
  // Security headers for every response. CSP is disabled: this is a JSON API and
  // Swagger UI loads its own assets, so a policy here would only break the docs.
  await app.register(
    fastifyHelmet as unknown as Parameters<NestFastifyApplication['register']>[0],
    {
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    },
  );

  // Socket.IO serves its handshake from its own server; CORS has to be handed to
  // the adapter or browser origins outside Fastify's allow-list are blocked.
  app.useWebSocketAdapter(new ConfiguredIoAdapter(app, config));

  // Attachment uploads are raw bytes, not JSON. Registered on the underlying
  // instance because Nest's body handling would otherwise reject the request
  // with 415 before it reaches the controller.
  const instance = app.getHttpAdapter().getInstance();
  instance.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer', bodyLimit: 25 * 1024 * 1024 },
    (_request, body, done) => done(null, body),
  );

  app.useLogger(app.get(Logger));
  app.setGlobalPrefix('api/v1', {
    // `/health` stays unprefixed so orchestrators and load balancers can probe
    // the container without knowing the API version.
    exclude: [{ path: 'health', method: RequestMethod.GET }],
  });
  app.useGlobalPipes(new ZodValidationPipe());
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableCors({ origin: [...config.corsOrigins], credentials: true });
  app.enableShutdownHooks();

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Samail API')
    .setDescription(
      'Control-plane API for projects, domains, mailboxes, templates, the mail pipeline and webmail.',
    )
    .setVersion(SAMAIL_VERSION)
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, 'bearer')
    .addApiKey({ type: 'apiKey', in: 'header', name: 'x-api-key' }, 'api-key')
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document, {
    jsonDocumentUrl: 'api/docs/openapi.json',
    swaggerOptions: { persistAuthorization: true },
  });

  return app;
}
