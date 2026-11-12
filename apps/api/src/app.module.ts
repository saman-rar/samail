import { Module, RequestMethod } from '@nestjs/common';
import type { DynamicModule } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';

import { AuditInterceptor } from './audit/audit.interceptor';
import { AuditModule } from './audit/audit.module';
import { ApiKeysModule } from './api-keys/api-keys.module';
import { AuthModule } from './auth/auth.module';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { SecurityModule } from './common/security/security.module';
import { ConfigModule } from './config/config.module';
import type { AppConfig } from './config/env';
import { DomainsModule } from './domains/domains.module';
import { HealthModule } from './health/health.module';
import { buildPinoOptions } from './logger';
import { MailboxesModule } from './mailboxes/mailboxes.module';
import { MailModule } from './mail/mail.module';
import { NotificationsModule } from './notifications/notifications.module';
import { OutboundWebhooksModule } from './outbound-webhooks/outbound-webhooks.module';
import { OtpModule } from './otp/otp.module';
import { PrismaModule } from './prisma/prisma.module';
import { ProjectsModule } from './projects/projects.module';
import { RateLimitModule } from './redis/rate-limit.module';
import { StalwartModule } from './stalwart/stalwart.module';
import { StatsModule } from './stats/stats.module';
import { TemplatesModule } from './templates/templates.module';
import { UsersModule } from './users/users.module';
import { WebhooksModule } from './webhooks/webhooks.module';
import { WebmailModule } from './webmail/webmail.module';

/**
 * Root module. Configuration is injected by `AppModule.register(config)` so the
 * validated env is available before any provider is instantiated.
 */
@Module({})
export class AppModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ConfigModule.forRoot(config),
        LoggerModule.forRoot({
          pinoHttp: buildPinoOptions(config),
          // Fastify 4 uses path-to-regexp 6, which rejects the '*' wildcard that
          // nestjs-pino uses by default. '(.*)' is the supported equivalent.
          forRoutes: [{ path: '(.*)', method: RequestMethod.ALL }],
        }),
        SecurityModule,
        RateLimitModule,
        PrismaModule,
        StalwartModule,
        HealthModule,
        AuthModule,
        UsersModule,
        ApiKeysModule,
        ProjectsModule,
        DomainsModule,
        MailboxesModule,
        TemplatesModule,
        MailModule,
        OtpModule,
        NotificationsModule,
        WebhooksModule,
        WebmailModule,
        OutboundWebhooksModule,
        StatsModule,
        AuditModule,
      ],
      providers: [
        // Order matters: authentication first, then role checks.
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
        { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
      ],
    };
  }
}
