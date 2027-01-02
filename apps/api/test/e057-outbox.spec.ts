import { expect, it, vi } from 'vitest';
import { OutboxService } from '../src/booking/outbox.service';
import { manageLinkExpiry } from '../src/booking/manage-link';

it('keeps the 500th character intact when recording a retry', async () => {
  const update = vi.fn();
  const prefix = 'x'.repeat(499);
  const prisma = {
    $queryRaw: vi
      .fn()
      .mockResolvedValueOnce([
        {
          id: 'row',
          type: 'client_confirmation',
          attempts: 1,
          payload: { appointmentId: 'visit' },
        },
      ])
      .mockResolvedValue([]),
    appointment: { findUnique: vi.fn().mockRejectedValue(new Error(prefix + '📩more')) },
    notificationOutbox: { update },
  };
  const worker = new OutboxService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  expect(await worker.drain()).toBe(1);
  expect(update.mock.calls[0]?.[0].data.lastError).toBe(prefix + '📩');
});

it.each([
  ['2026-03-25T09:00:00Z', '2026-04-01T08:00:00Z'],
  ['2026-10-21T08:00:00Z', '2026-10-28T09:00:00Z'],
])('keeps the local link deadline a week after %s', (visit, expiry) => {
  expect(manageLinkExpiry(new Date(visit), 'Europe/Warsaw')).toEqual(new Date(expiry));
});
