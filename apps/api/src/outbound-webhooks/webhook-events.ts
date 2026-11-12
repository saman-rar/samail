/** Events an endpoint can subscribe to. `*` means every event. */
export const WEBHOOK_EVENTS = [
  'message.queued',
  'message.sent',
  'message.delivered',
  'message.bounced',
  'message.failed',
  'webhook.test',
] as const;

export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

/** Envelope posted to endpoints. `id` is the delivery id, so receivers can dedupe. */
export interface WebhookPayload {
  id: string;
  event: WebhookEvent;
  createdAt: string;
  projectId: string;
  data: Record<string, unknown>;
}

export function isWebhookEvent(value: string): value is WebhookEvent {
  return (WEBHOOK_EVENTS as readonly string[]).includes(value);
}

/** An endpoint with `events: ['*']` receives everything, including future events. */
export function endpointWants(events: readonly string[], event: WebhookEvent): boolean {
  return events.includes('*') || events.includes(event);
}
