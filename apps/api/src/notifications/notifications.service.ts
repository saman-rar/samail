import { Injectable } from '@nestjs/common';
import type { SendNotificationRequest, SendNotificationResponse } from '@mailstack/contracts';

import { MailService } from '../mail/mail.service';

@Injectable()
export class NotificationsService {
  constructor(private readonly mail: MailService) {}

  /**
   * Every recipient becomes its own Message so delivery status is tracked per
   * address. Variables are merged: request-level defaults, then per-recipient.
   */
  async send(projectId: string, input: SendNotificationRequest): Promise<SendNotificationResponse> {
    const messageIds: string[] = [];

    for (const recipient of input.recipients) {
      const result = await this.mail.send(
        { projectId },
        {
          to: recipient.to,
          template: input.template,
          subject: input.subject,
          from: input.from,
          variables: { ...(input.variables ?? {}), ...(recipient.variables ?? {}) },
          metadata: { channel: 'notification' },
        },
      );
      messageIds.push(result.id);
    }

    return { queued: messageIds.length, messageIds };
  }
}
