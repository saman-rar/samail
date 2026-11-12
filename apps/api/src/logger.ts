import { randomUUID } from 'node:crypto';

import type { Options } from 'pino-http';

import type { AppConfig } from './config/env';

const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'req.headers["x-stalwart-webhook-secret"]',
  'res.headers["set-cookie"]',
  '*.password',
  '*.currentPassword',
  '*.newPassword',
  '*.passwordEnc',
  '*.secret',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.key',
  '*.privateKey',
];

/**
 * Pino configuration for the HTTP logger. Request ids are generated here (or
 * propagated from `x-request-id`) so that logs, API error bodies and webhook
 * deliveries can be correlated.
 */
export function buildPinoOptions(config: AppConfig): Options {
  return {
    level: config.logLevel,
    redact: {
      paths: REDACT_PATHS,
      censor: '[redacted]',
      remove: false,
    },
    genReqId: (request, response) => {
      const incoming = request.headers['x-request-id'];
      const id = typeof incoming === 'string' && incoming.length > 0 ? incoming : randomUUID();
      response.setHeader('x-request-id', id);
      return id;
    },
    autoLogging: {
      ignore: (request) => request.url === '/health',
    },
    ...(config.isProduction
      ? {}
      : {
          transport: {
            target: 'pino-pretty',
            options: {
              singleLine: true,
              colorize: true,
              translateTime: 'HH:MM:ss.l',
              ignore: 'pid,hostname,req,res,responseTime',
            },
          },
        }),
  };
}
