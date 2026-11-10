import { randomUUID } from 'node:crypto';

import { Inject, Injectable, Logger } from '@nestjs/common';
import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';

import { APP_CONFIG } from '../config/config.constants';
import type { AppConfig } from '../config/env';

export interface OutgoingMail {
  from: string;
  fromName?: string | null;
  replyTo?: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  html?: string | null;
  text?: string | null;
  /** Message-ID we generate so delivery events can be correlated. */
  messageId: string;
  headers?: Record<string, string>;
}

export interface SendResult {
  messageId: string;
  accepted: string[];
  rejected: string[];
  response: string;
}

/**
 * SMTP submission to Stalwart.
 *
 * Each project domain has its own hidden service account; the transport is
 * created per message because the credentials differ per domain. 587 uses
 * STARTTLS (`secure: false` + `requireTLS`), 465 uses implicit TLS.
 */
@Injectable()
export class MailTransportService {
  private readonly logger = new Logger(MailTransportService.name);

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  newMessageId(fromDomain: string): string {
    return `<${randomUUID()}@${fromDomain}>`;
  }

  async send(mail: OutgoingMail, credentials: { user: string; pass: string }): Promise<SendResult> {
    const transport: Transporter = nodemailer.createTransport({
      host: this.config.smtp.host,
      port: this.config.smtp.port,
      secure: this.config.smtp.secure,
      requireTLS: !this.config.smtp.secure,
      auth: { user: credentials.user, pass: credentials.pass },
      tls: { rejectUnauthorized: !this.config.smtp.allowInvalidCerts },
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 30_000,
    });

    try {
      const info = await transport.sendMail({
        envelope: {
          from: mail.from,
          to: [...mail.to, ...mail.cc, ...mail.bcc],
        },
        from: mail.fromName ? `${mail.fromName} <${mail.from}>` : mail.from,
        to: mail.to,
        cc: mail.cc.length > 0 ? mail.cc : undefined,
        bcc: mail.bcc.length > 0 ? mail.bcc : undefined,
        replyTo: mail.replyTo,
        subject: mail.subject,
        html: mail.html ?? undefined,
        text: mail.text ?? undefined,
        messageId: mail.messageId,
        headers: mail.headers,
      });

      return {
        messageId: info.messageId,
        accepted: (info.accepted ?? []).map(String),
        rejected: (info.rejected ?? []).map(String),
        response: info.response ?? '',
      };
    } finally {
      transport.close();
    }
  }
}
