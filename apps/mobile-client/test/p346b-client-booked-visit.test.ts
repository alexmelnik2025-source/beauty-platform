import { expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import { bookedVisitApi } from '../src/bookedVisit';
import { saveSummaryPreference } from '../src/visitSummaryPreference';

function client(token: string | null) {
  const request = vi.fn<typeof fetch>();
  const store = { get: async () => token, set: vi.fn<(value: string | null) => Promise<void>>() };
  const api = new ClientApi('', store, request);
  return { api, request, store };
}

it('restores the switch locally when there is no saved session', async () => {
  const { api, request } = client(null);
  await api.restore();
  const update = vi.fn();

  await expect(saveSummaryPreference(api, false, true, update)).rejects.toMatchObject({
    status: 401,
  });
  expect(update.mock.calls).toEqual([[true], [false]]);
  expect(request).not.toHaveBeenCalled();
});

it('does not treat an empty save response as confirmation of an opt-in', async () => {
  const { api, request } = client('session');
  request
    .mockResolvedValueOnce(Response.json({ locale: 'pl' }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  await api.restore();
  const update = vi.fn();

  await expect(saveSummaryPreference(api, false, true, update)).rejects.toMatchObject({
    status: 502,
  });
  expect(update.mock.calls).toEqual([[true], [false]]);
});

it('propagates a storage failure without restoring the switch after sign-out', async () => {
  const { api, request, store } = client('session');
  request
    .mockResolvedValueOnce(Response.json({ locale: 'pl' }))
    .mockResolvedValueOnce(new Response(null, { status: 401 }));
  await api.restore();
  const failure = new Error('Cannot clear damaged storage');
  store.set.mockRejectedValueOnce(failure);
  const update = vi.fn();

  await expect(saveSummaryPreference(api, true, false, update)).rejects.toBe(failure);
  expect(store.set).toHaveBeenCalledWith(null);
  expect(api.signedIn).toBe(false);
  expect(update.mock.calls).toEqual([[false]]);
});

it('reads a partial guest visit and keeps its link when a later read reports cancellation', async () => {
  const { api, request } = client('session');
  const ended = vi.fn();
  const visit = bookedVisitApi(api, 'link', ended);
  const partial = { id: 'one' };
  const cancelled = { id: 'one', status: 'cancelled' };
  request
    .mockResolvedValueOnce(Response.json(partial))
    .mockResolvedValueOnce(Response.json({ locale: 'pl' }))
    .mockResolvedValueOnce(Response.json(cancelled));

  await expect(visit.appointment('one')).resolves.toEqual(partial);
  await api.restore();
  await expect(visit.appointment('one')).resolves.toEqual(cancelled);
  expect(visit.canUsePromo()).toBe(false);
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    '/v1/public/appointments/link',
    '/v1/client/me',
    '/v1/public/appointments/link',
  ]);
  expect(ended).not.toHaveBeenCalled();
});

it('surfaces an already cancelled visit when the link refuses a move after session expiry', async () => {
  const { api, request } = client('session');
  request
    .mockResolvedValueOnce(Response.json({ locale: 'pl' }))
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(
      Response.json({ error: { code: 'TOO_LATE_TO_CHANGE' } }, { status: 409 }),
    )
    .mockResolvedValueOnce(Response.json({ id: 'one', status: 'cancelled' }));
  await api.restore();
  const ended = vi.fn();
  const visit = bookedVisitApi(api, 'link', ended);

  await expect(visit.reschedule('one', '2027-01-02T10:00:00Z', 'move')).rejects.toMatchObject({
    status: 409,
    code: 'TOO_LATE_TO_CHANGE',
  });
  await expect(visit.appointment('one')).resolves.toMatchObject({ status: 'cancelled' });
  expect(ended).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledTimes(4);
});
