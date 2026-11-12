import type { INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import type { ServerOptions } from 'socket.io';

import type { AppConfig } from '../config/env';

/**
 * Socket.IO runs its own HTTP server inside the Nest app, so `enableCors` on the
 * Fastify instance does not apply to it. Without this adapter the Engine.IO
 * handshake answers without `Access-Control-Allow-Origin` and every browser on a
 * different origin is blocked before the namespace middleware can even run.
 */
export class ConfiguredIoAdapter extends IoAdapter {
  constructor(
    app: INestApplicationContext,
    private readonly config: AppConfig,
  ) {
    super(app);
  }

  override createIOServer(port: number, options?: ServerOptions): unknown {
    return super.createIOServer(port, {
      ...options,
      cors: {
        origin: [...this.config.corsOrigins],
        credentials: true,
      },
    });
  }
}
