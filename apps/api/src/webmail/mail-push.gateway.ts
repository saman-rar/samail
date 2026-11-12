import { Logger } from '@nestjs/common';
import type { OnGatewayConnection, OnGatewayDisconnect, OnGatewayInit } from '@nestjs/websockets';
import { WebSocketGateway } from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';

import { MailboxSocketGuard } from './mailbox-socket.guard';
import type { MailboxSocketPrincipal } from './mailbox-socket.guard';
import { MAIL_PUSH_EVENT } from './mail-push.service';
import { MailPushService } from './mail-push.service';

/** Socket.IO namespace the browser connects to. */
export const MAIL_PUSH_NAMESPACE = '/mail';

/** Room holding every socket subscribed to one mailbox. */
export function mailboxRoom(mailboxId: string): string {
  return `mailbox:${mailboxId}`;
}

interface MailSocketData {
  mailboxId?: string;
}

/**
 * Emits `MailPushEvent` payloads on the `mail` namespace.
 *
 * The adapter is Nest's default `IoAdapter`, which attaches itself to the
 * Fastify server (there is no `useWebSocketAdapter` call in `app.factory.ts`),
 * so this gateway is mounted on the existing HTTP server with no extra wiring.
 */
@WebSocketGateway({ namespace: MAIL_PUSH_NAMESPACE })
export class MailPushGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(MailPushGateway.name);

  constructor(
    private readonly push: MailPushService,
    private readonly guard: MailboxSocketGuard,
  ) {}

  /**
   * The handshake middleware is the only way to fail a socket with
   * `connect_error`: a `next(error)` here becomes `connect_error` on the
   * client, while disconnecting after `connection` would surface as a plain
   * `disconnect`.
   *
   * CORS is enforced by the Fastify adapter for the HTTP transports, and by
   * `MailboxSocketGuard.isOriginAllowed` for the handshake itself — the
   * decorator cannot read `APP_CONFIG` because it is evaluated at import time.
   */
  afterInit(namespace: Namespace): void {
    namespace.use((socket, next) => {
      void this.authenticate(socket)
        .then((principal) => {
          socket.data.mailboxId = principal.mailboxId;
          next();
        })
        .catch((error: unknown) => {
          this.logger.debug(`Rejected mail socket: ${describeError(error)}`);
          next(new Error('Unauthorized'));
        });
    });
  }

  async handleConnection(client: Socket): Promise<void> {
    const mailboxId = socketMailboxId(client);
    if (!mailboxId) {
      // Only reachable if the middleware was bypassed (e.g. a second namespace
      // sharing the connection); never hold a socket without a mailbox.
      client.disconnect(true);
      return;
    }

    const room = mailboxRoom(mailboxId);
    await client.join(room);

    try {
      await this.push.acquire(mailboxId, (event) => {
        client.nsp.to(room).emit(MAIL_PUSH_EVENT, event);
      });
    } catch (error) {
      this.logger.warn(
        `Could not subscribe to push for mailbox ${mailboxId}: ${describeError(error)}`,
      );
    }
  }

  async handleDisconnect(client: Socket): Promise<void> {
    const mailboxId = socketMailboxId(client);
    if (mailboxId) {
      await this.push.release(mailboxId);
    }
  }

  private async authenticate(socket: Socket): Promise<MailboxSocketPrincipal> {
    const header = socket.handshake.headers.origin;
    const origin = Array.isArray(header) ? header[0] : header;

    if (!this.guard.isOriginAllowed(origin)) {
      throw new Error('Origin not allowed');
    }

    const principal = await this.guard.authenticate(socket.handshake.auth);
    if (!principal) {
      throw new Error('Unauthorized');
    }

    return principal;
  }
}

function socketMailboxId(client: Socket): string | undefined {
  const data = client.data as MailSocketData;
  return data.mailboxId;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
