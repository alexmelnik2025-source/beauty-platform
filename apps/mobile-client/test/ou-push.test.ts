import { expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import { appointmentFromPush, waitlistEntryFromPush } from '../src/push';
import { saveSummaryPreference } from '../src/visitSummaryPreference';

vi.mock('react-native', () => ({}));
vi.mock('expo-secure-store', () => ({}));

it('only opens a visit for a non-empty appointment id in notification data', () => {
  expect(appointmentFromPush({ appointmentId: 'visit-1' })).toBe('visit-1');
  for (const data of [null, {}, 1, { appointmentId: ' ' }, { appointmentId: 7 }]) {
    expect(appointmentFromPush(data)).toBeNull();
  }
});

it('registers the phone and its current language with the client session', async () => {
  const fetchFn = vi.fn(async (_url: string, init?: RequestInit) =>
    init?.method === 'GET' ? Response.json({ locale: 'pl' }) : new Response(null, { status: 204 }),
  );
  const api = new ClientApi('', { get: async () => 'session', set: async () => {} }, fetchFn);
  await api.restore();
  for (const locale of ['pl', 'uk'] as const) {
    await api.registerPushDevice('ExpoPushToken[exampledevice]', 'ios', locale);
    expect(fetchFn).toHaveBeenLastCalledWith(
      '/v1/client/push-devices',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ authorization: 'Bearer session' }),
        body: JSON.stringify({ token: 'ExpoPushToken[exampledevice]', platform: 'ios', locale }),
      }),
    );
  }
});

it('restores the previous switch value when the server refuses the change', async () => {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  const save = vi.spyOn(api, 'setReceiveVisitSummary').mockRejectedValue(new Error('offline'));
  const update = vi.fn();
  await expect(saveSummaryPreference(api, true, false, update)).rejects.toThrow('offline');
  expect(save).toHaveBeenCalledWith(false);
  expect(update.mock.calls).toEqual([[false], [true]]);
});

it('opens a waiting list card only for a typed offer with an entry id', () => {
  expect(waitlistEntryFromPush({ type: 'waitlist_offer', waitlistEntryId: ' row ' })).toBe('row');
  for (const data of [
    { waitlistEntryId: 'row' },
    { type: 'waitlist_offer', waitlistEntryId: ' ' },
    { type: 'waitlist_offer', appointmentId: 'visit' },
  ])
    expect(waitlistEntryFromPush(data)).toBeNull();
});
