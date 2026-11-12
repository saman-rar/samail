import type { MessageStatus } from '@samail/contracts';

import { resolveStalwartStatus } from './stalwart-events.service';

/**
 * One case per event in the WebHook subscription
 * (infra/scripts/stalwart-configure.mjs lists the same identifiers).
 */
describe('resolveStalwartStatus', () => {
  const cases: Array<[type: string, local: boolean, expected: MessageStatus | undefined]> = [
    ['queue.authenticated-message-queued', true, 'DELIVERED'],
    ['queue.authenticated-message-queued', false, 'SENT'],
    ['queue.message-queued', false, 'SENT'],
    ['delivery.delivered', false, 'DELIVERED'],
    ['delivery.delivered', true, 'DELIVERED'],
    ['delivery.failed', false, 'DEFERRED'],
    ['delivery.dsn-temp-fail', false, 'DEFERRED'],
    ['delivery.dsn-perm-fail', false, 'BOUNCED'],
    ['delivery.rcpt-to-rejected', false, 'BOUNCED'],
    ['delivery.message-rejected', false, 'BOUNCED'],
    ['auth.success', false, undefined],
    ['delivery.attempt-start', false, undefined],
    ['delivery.completed', false, undefined],
  ];

  it.each(cases)('%s (local=%s) -> %s', (type, local, expected) => {
    expect(resolveStalwartStatus(type, local)).toBe(expected);
  });

  it('is case-insensitive', () => {
    expect(resolveStalwartStatus('DELIVERY.DSN-PERM-FAIL', false)).toBe('BOUNCED');
  });
});

describe('webhook subscription coverage', () => {
  const subscribed = [
    'queue.authenticated-message-queued',
    'delivery.delivered',
    'delivery.failed',
    'delivery.dsn-temp-fail',
    'delivery.dsn-perm-fail',
    'delivery.rcpt-to-rejected',
    'delivery.message-rejected',
  ];

  it('maps every subscribed event to a status or records it explicitly', () => {
    for (const event of subscribed) {
      const status = resolveStalwartStatus(event, false);
      expect(status).not.toBeUndefined();
    }
  });
});
