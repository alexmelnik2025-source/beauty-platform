import { expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import { waitlistChoice, waitlistDays } from '../src/waitlist';

const timezone = 'Europe/Warsaw';

it('offers the full days and keeps an existing entry when the day is pressed again', () => {
  const days = waitlistDays('2026-12-31', ['2027-01-01'], 3);
  expect(days).toEqual(['2026-12-31', '2027-01-02']);
  expect(waitlistChoice(false, ' Anna ', false, '', timezone)).toEqual({
    kind: 'join',
    name: 'Anna',
    phone: null,
  });
  expect(waitlistChoice(true, '', true, '', timezone)).toEqual({ kind: 'joined' });
});

it('identifies the missing phone field before joining with automatic booking', () => {
  expect(waitlistChoice(false, 'Anna', true, ' ', timezone)).toEqual({ kind: 'phone' });
  expect(waitlistChoice(false, 'Anna', true, '600 123 456', timezone)).toEqual({
    kind: 'join',
    name: 'Anna',
    phone: '+48600123456',
  });
});

it('can retry cancelling the same waitlist entry after a network failure', async () => {
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ token: 'session', person: { locale: 'pl' } }))
    .mockRejectedValueOnce(new TypeError('Offline'))
    .mockResolvedValueOnce(Response.json({ id: 'entry', status: 'cancelled' }));
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() }, transport);
  await api.verifyCode('anna@example.com', '123456', 'pl');
  await expect(api.leaveWaitlist('entry')).rejects.toThrow('Offline');
  expect(api.signedIn).toBe(true);
  await expect(api.leaveWaitlist('entry')).resolves.toMatchObject({
    id: 'entry',
    status: 'cancelled',
  });
  expect(transport.mock.calls.slice(1).map(([url, init]) => [url, init?.method])).toEqual([
    ['/v1/client/waitlist/entry/cancel', 'POST'],
    ['/v1/client/waitlist/entry/cancel', 'POST'],
  ]);
});
