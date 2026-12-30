import { act, createElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ClientApi, type ClientWaitlistEntry } from '../src/api';
import { useClientPush } from '../src/push';
import { answerOffer, minutesLeft } from '../src/waitlistOffer';

const native = vi.hoisted(() => ({
  alert: vi.fn(),
  listen: vi.fn(),
  last: vi.fn(),
  permission: vi.fn(),
  request: vi.fn(),
  token: vi.fn(),
}));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' }, Alert: { alert: native.alert } }));
vi.mock('expo-secure-store', () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}));
vi.mock('expo-notifications', () => ({
  setNotificationHandler: vi.fn(),
  addNotificationResponseReceivedListener: native.listen,
  getLastNotificationResponse: native.last,
  clearLastNotificationResponse: vi.fn(),
  getPermissionsAsync: native.permission,
  requestPermissionsAsync: native.request,
  getExpoPushTokenAsync: native.token,
}));

const { createRoot } = await vi.importActual<{
  createRoot(container: unknown): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot> | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

async function mount(canAskAgain: boolean) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument }),
  );
  native.permission.mockResolvedValue({ granted: false, canAskAgain });
  native.request.mockResolvedValue({ granted: false });
  native.alert.mockImplementation((_, __, buttons) => buttons[1].onPress());
  native.listen.mockReturnValue({ remove: vi.fn() });
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  const visit = vi.fn();
  const offer = vi.fn();
  function Client() {
    useClientPush(api, 'person', 'pl', visit, offer);
    return null;
  }
  await act(async () => root!.render(createElement(Client)));
  await vi.dynamicImportSettled();
  return { visit, offer, tap: native.listen.mock.calls[0]![0] };
}

function response(identifier: string, data: unknown) {
  return { notification: { request: { identifier, content: { data } } } };
}
const payload = { type: 'waitlist_offer', waitlistEntryId: ' row ' };

it('stops before fetching a token when the system denies permission', async () => {
  await mount(true);
  expect(native.request).toHaveBeenCalledOnce();
  expect(native.token).not.toHaveBeenCalled();
});

it('opens a saved tap once even if replayed by the listener, without prompting after permanent denial', async () => {
  const saved = response('a', payload);
  native.last.mockReturnValue(saved);
  const { offer, tap } = await mount(false);
  expect(native.alert).not.toHaveBeenCalled();
  expect(native.request).not.toHaveBeenCalled();
  expect(native.token).not.toHaveBeenCalled();
  tap(saved);
  expect(offer.mock.calls).toEqual([['row']]);
  tap(response('b', payload));
  expect(offer).toHaveBeenCalledTimes(2);
});

it('ignores unknown and incomplete offers even with an unrelated appointment id', async () => {
  const { visit, offer, tap } = await mount(false);
  tap(response('a', null));
  tap(response('b', { type: 'unknown', appointmentId: 'visit', waitlistEntryId: 'row' }));
  tap(response('c', { type: 'waitlist_offer', waitlistEntryId: ' ', appointmentId: 'visit' }));
  expect(visit).not.toHaveBeenCalled();
  expect(offer).not.toHaveBeenCalled();
  tap(response('d', { type: 'visit_summary', appointmentId: 'visit' }));
  expect(visit).toHaveBeenCalledExactlyOnceWith('visit');
});

it('expires exactly at salon midnight and treats an ambiguous deadline as expired', () => {
  const deadline = '2027-01-01T00:00:00+01:00';
  const now = Date.parse('2026-12-31T23:00:00Z');
  expect(minutesLeft(deadline, now - 1)).toBe(1);
  expect(minutesLeft(deadline, now)).toBe(0);
  expect(minutesLeft('2027-01-01T00:00:00', now)).toBe(0);
});

it('preserves OFFER_GONE when an incomplete visit precedes a possible booking', async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ locale: 'pl' }));
  const api = new ClientApi('', { get: async () => 'session', set: vi.fn() }, fetch);
  await api.restore();
  const entry = {
    id: 'row',
    salon: { slug: 'studio' },
    serviceId: 'cut',
    offer: { date: '2027-01-01', time: '12:00', staffName: 'Ola' },
  } as ClientWaitlistEntry;
  const partial = { status: 'confirmed' };
  const match = {
    ...partial,
    salon: entry.salon,
    service: { id: 'cut' },
    staff: { displayName: 'Ola' },
    date: '2027-01-01',
    time: '12:00',
  };
  for (const list of [{}, { items: [null, { id: 'row', status: 'booked' }] }]) {
    fetch
      .mockResolvedValueOnce(Response.json({ error: { code: 'OFFER_GONE' } }, { status: 410 }))
      .mockResolvedValueOnce(Response.json(list));
    await expect(answerOffer(api, entry, 'confirm', '')).resolves.toBe(
      'items' in list ? 'confirm' : 'offerGone',
    );
  }
  for (const [visits, result] of [
    [{}, 'offerGone'],
    [{ items: [partial] }, 'offerGone'],
    [{ items: [partial, match] }, 'confirm'],
  ] as const) {
    fetch
      .mockResolvedValueOnce(Response.json({ error: { code: 'OFFER_GONE' } }, { status: 410 }))
      .mockResolvedValueOnce(Response.json({ items: [] }))
      .mockResolvedValueOnce(Response.json(visits));
    await expect(answerOffer(api, entry, 'confirm', '')).resolves.toBe(result);
  }
});
