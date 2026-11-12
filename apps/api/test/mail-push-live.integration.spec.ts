import { JwtService } from '@nestjs/jwt';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';

import { createApp } from '../src/app.factory';
import { loadConfig } from '../src/config/env';
import type { AppConfig } from '../src/config/env';
import { loadEnvFiles } from '../src/config/env-file';

loadEnvFiles();
const CONFIG: AppConfig = loadConfig();

/** Engine.IO v4 over polling: enough to drive a Socket.IO namespace handshake. */
class SocketIoProbe {
  constructor(private readonly baseUrl: string) {}

  async open(headers: Record<string, string> = {}): Promise<string> {
    const response = await fetch(`${this.baseUrl}/socket.io/?EIO=4&transport=polling`, { headers });
    const body = await response.text();
    const payload = JSON.parse(body.slice(1)) as { sid?: string };
    if (!payload.sid) throw new Error(`Unexpected handshake payload: ${body}`);
    return payload.sid;
  }

  async connectNamespace(sid: string, auth: unknown): Promise<void> {
    await fetch(`${this.baseUrl}/socket.io/?EIO=4&transport=polling&sid=${sid}`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain;charset=UTF-8' },
      body: `40/mail,${JSON.stringify(auth)}`,
    });
  }

  async read(sid: string): Promise<string> {
    const response = await fetch(`${this.baseUrl}/socket.io/?EIO=4&transport=polling&sid=${sid}`);
    return response.text();
  }
}

describe('mail push over the Fastify server', () => {
  let app: NestFastifyApplication;
  let probe: SocketIoProbe;
  let token: string;

  beforeAll(async () => {
    app = await createApp(CONFIG);
    await app.listen({ port: 0, host: '127.0.0.1' });

    const address = app.getHttpServer().address();
    if (!address || typeof address === 'string') {
      throw new Error('The Fastify server did not expose a TCP port');
    }
    probe = new SocketIoProbe(`http://127.0.0.1:${address.port}`);

    token = await new JwtService({}).signAsync(
      { sub: 'smoke-mailbox', email: 'smoke@example.com', typ: 'mail', kind: 'mailbox' },
      { secret: CONFIG.jwtSecret },
    );
  }, 30_000);

  afterAll(async () => {
    await app?.close();
  });

  it('accepts a namespace connection with a mail token', async () => {
    const sid = await probe.open();

    await probe.connectNamespace(sid, { token });

    await expect(probe.read(sid)).resolves.toContain('40/mail,');
  });

  it('rejects a namespace connection with a bad token', async () => {
    const sid = await probe.open();

    await probe.connectNamespace(sid, { token: 'not-a-jwt' });

    await expect(probe.read(sid)).resolves.toContain('44/mail,');
  });

  it('rejects a namespace connection from a foreign origin', async () => {
    const sid = await probe.open({ origin: 'http://evil.example' });

    await probe.connectNamespace(sid, { token });

    await expect(probe.read(sid)).resolves.toContain('44/mail,');
  });
});
