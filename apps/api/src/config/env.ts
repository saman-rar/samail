import { z } from 'zod';

export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

const DEFAULT_CORS_ORIGINS = 'http://localhost:3000';

function isPostgresUrl(value: string): boolean {
  return value.startsWith('postgresql://') || value.startsWith('postgres://');
}

function isRedisUrl(value: string): boolean {
  return value.startsWith('redis://') || value.startsWith('rediss://');
}

/**
 * The single source of truth for environment variables. Parsing happens once at
 * boot so that a misconfigured deployment fails immediately with a readable
 * message instead of failing later inside a request.
 */
export const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(4000),

  DATABASE_URL: z
    .string()
    .min(1)
    .refine(isPostgresUrl, 'must be a postgresql:// connection string'),
  REDIS_URL: z.string().min(1).refine(isRedisUrl, 'must be a redis:// connection string'),

  CORS_ORIGINS: z.string().default(DEFAULT_CORS_ORIGINS),
  APP_BASE_URL: z.url().default('http://localhost:4000'),
  WEB_BASE_URL: z.url().default('http://localhost:3000'),

  STALWART_BASE_URL: z.url().default('http://localhost:8080'),
  STALWART_ADMIN_USER: z.string().min(1).default('admin'),
  STALWART_ADMIN_PASSWORD: z.string().min(8),
  STALWART_WEBHOOK_SECRET: z.string().min(16),
  /** Hostname published in MX/PTR records (the server's mail FQDN). */
  MAIL_HOSTNAME: z.string().min(3).default('mail.localtest.me'),

  /** SMTP submission endpoint (Stalwart). 587 uses STARTTLS, 465 implicit TLS. */
  SMTP_HOST: z.string().min(1).default('127.0.0.1'),
  SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(587),
  SMTP_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  SMTP_ALLOW_INVALID_CERTS: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),

  JWT_SECRET: z.string().min(32, 'must be at least 32 characters'),
  ENCRYPTION_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, 'must be 64 hex characters (32 bytes)'),

  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
});

export type RawEnv = z.infer<typeof EnvSchema>;

export interface StalwartConfig {
  readonly baseUrl: string;
  readonly adminUser: string;
  readonly adminPassword: string;
  readonly webhookSecret: string;
}

export interface AppConfig {
  readonly nodeEnv: RawEnv['NODE_ENV'];
  readonly isProduction: boolean;
  readonly port: number;
  readonly databaseUrl: string;
  readonly redisUrl: string;
  readonly corsOrigins: readonly string[];
  readonly appBaseUrl: string;
  readonly webBaseUrl: string;
  readonly stalwart: StalwartConfig;
  readonly mailHostname: string;
  readonly smtp: {
    readonly host: string;
    readonly port: number;
    readonly secure: boolean;
    readonly allowInvalidCerts: boolean;
  };
  readonly jwtSecret: string;
  readonly encryptionKey: string;
  readonly logLevel: LogLevel;
}

export class EnvValidationError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(
      `Invalid environment configuration:\n${issues.map((issue) => `  - ${issue}`).join('\n')}`,
    );
    this.name = 'EnvValidationError';
    this.issues = issues;
  }
}

export function parseCorsOrigins(value: string): string[] {
  return value
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}

/** Parses and validates `process.env` (or any compatible record). */
export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = EnvSchema.safeParse(source);

  if (!result.success) {
    const issues = result.error.issues.map((issue) => {
      const path = issue.path.join('.') || '(root)';
      return `${path}: ${issue.message}`;
    });
    throw new EnvValidationError(issues);
  }

  const env = result.data;

  return {
    nodeEnv: env.NODE_ENV,
    isProduction: env.NODE_ENV === 'production',
    port: env.PORT,
    databaseUrl: env.DATABASE_URL,
    redisUrl: env.REDIS_URL,
    corsOrigins: parseCorsOrigins(env.CORS_ORIGINS),
    appBaseUrl: env.APP_BASE_URL,
    webBaseUrl: env.WEB_BASE_URL,
    stalwart: {
      baseUrl: env.STALWART_BASE_URL,
      adminUser: env.STALWART_ADMIN_USER,
      adminPassword: env.STALWART_ADMIN_PASSWORD,
      webhookSecret: env.STALWART_WEBHOOK_SECRET,
    },
    mailHostname: env.MAIL_HOSTNAME.toLowerCase(),
    smtp: {
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      allowInvalidCerts: env.SMTP_ALLOW_INVALID_CERTS,
    },
    jwtSecret: env.JWT_SECRET,
    encryptionKey: env.ENCRYPTION_KEY.toLowerCase(),
    logLevel: env.LOG_LEVEL,
  };
}
