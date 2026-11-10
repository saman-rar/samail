import { parseStalwartEvents } from './stalwart-webhook.controller';

describe('parseStalwartEvents', () => {
  it('parses a batched event payload captured from Stalwart v1.1.0', () => {
    const payload = {
      events: [
        {
          id: '17943213742365',
          createdAt: '2026-11-10T14:36:14Z',
          type: 'queue.authenticated-message-queued',
          data: {
            queueId: 339825393213112320,
            from: 'noreply@example.com',
            to: ['bob@example.com'],
          },
        },
        {
          id: '17943213742366',
          createdAt: '2026-11-10T14:36:15Z',
          type: 'delivery.delivered',
          data: { queueId: 339825393213112320 },
        },
      ],
    };

    const events = parseStalwartEvents(payload);

    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      type: 'queue.authenticated-message-queued',
      data: { from: 'noreply@example.com' },
    });
    expect(events[1]?.type).toBe('delivery.delivered');
  });

  it('accepts a single event object', () => {
    const events = parseStalwartEvents({ type: 'auth.success', data: { accountName: 'admin' } });
    expect(events).toHaveLength(1);
    expect(events[0]?.data.accountName).toBe('admin');
  });

  it('ignores events without a type and non-object payloads', () => {
    expect(parseStalwartEvents({ events: [{ data: {} }] })).toEqual([]);
    expect(parseStalwartEvents(null)).toEqual([]);
    expect(parseStalwartEvents('nope')).toEqual([]);
  });

  it('defaults data to an empty object when absent', () => {
    expect(parseStalwartEvents({ type: 'auth.success' })[0]?.data).toEqual({});
  });
});
