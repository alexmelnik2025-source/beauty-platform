import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Pressable, TextInput, Text } from 'react-native';
import {
  ClientApi,
  type ClientAppointment,
  type ClientWaitlistEntry,
  type PublicLocation,
} from '../src/api';
import { formatDay } from '../src/format';
import { DICTIONARIES } from '../src/i18n';
import { WaitlistPanel } from '../src/screens/WaitlistPanel';
import { WaitlistOfferCard } from '../src/screens/WaitlistOfferCard';

jest.mock('react-native', () => ({
  Platform: { OS: 'android', select: (choices: { default: unknown }) => choices.default },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  Keyboard: { dismiss: jest.fn() },
  StyleSheet: { create: (s: unknown) => s },
  ScrollView: ({ children }: { children: ReactNode }) => children,
  View: ({ children }: { children: ReactNode }) => children,
  Text: jest.fn(() => null),
  TextInput: jest.fn(() => null),
  Pressable: jest.fn(() => null),
  Switch: jest.fn(() => null),
}));
jest.mock('../src/KeyboardSafe', () => ({
  KeyboardSafe: ({ children }: { children: ReactNode }) => children,
}));

let root: ReturnType<typeof createRoot>;
const api = new ClientApi('', { get: async () => null, set: async () => {} });
beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers({ now: Date.parse('2027-01-14T10:00:00Z') });
  jest.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: {} });
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.restoreAllMocks();
  jest.useRealTimers();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});
const t = DICTIONARIES.en;
const controls = () => jest.mocked(Pressable).mock.calls.map(([p]) => p);
const button = (prefix: string) =>
  controls().findLast((p) => p.accessibilityLabel?.startsWith(prefix))!;
const press = (prefix: string) =>
  act(async () => {
    button(prefix).onPress!(null!);
  });
const input = () => jest.mocked(TextInput).mock.lastCall![0];
const date = '2027-01-15';
const full = { durationMinutes: 30, slots: [] as { time: string }[] };
async function openPanel() {
  await act(async () =>
    root.render(
      createElement(WaitlistPanel, {
        api,
        t,
        locale: 'en',
        salon: { slug: 'studio' } as PublicLocation,
        serviceId: 'cut',
        signedIn: true,
        duration: 30,
        days: new Map([[date, full]]),
      }),
    ),
  );
  await press(t.waitlist.open);
}
const result = jest.fn();
const ended = jest.fn();
const offer = {
  date,
  time: '12:00',
  expiresAt: '2027-01-14T10:01:00Z',
  needsPhone: false,
  staffName: 'Anna',
  durationMinutes: 30,
};
const show = (
  changes: Partial<typeof offer> = {},
  salon: { name: string; timezone?: string; slug?: string } = {
    name: 'Studio',
    timezone: 'Europe/Warsaw',
    slug: 'studio',
  },
) =>
  act(async () =>
    root.render(
      createElement(WaitlistOfferCard, {
        api,
        t,
        locale: 'en',
        onResult: result,
        onSessionEnded: ended,
        entry: {
          id: 'w',
          salon,
          offer: { ...offer, ...changes },
        } as ClientWaitlistEntry,
      }),
    ),
  );
const label = t.waitlist.wait + ': ' + formatDay(date, 'en');
const saved = {
  id: 'w',
  salon: { slug: 'studio' },
  serviceId: 'cut',
  staffId: null,
  date,
  status: 'waiting',
  windowFrom: null,
  windowTo: null,
} as ClientWaitlistEntry;
it.each([true, false])(
  'finds a saved day among partial rows after a repeat join or timeout (confirmed=%s)',
  async (confirmed) => {
    const write = jest.spyOn(api, 'joinWaitlist');
    if (confirmed) write.mockResolvedValue({ date, status: 'waiting', alreadyWaiting: true });
    else write.mockRejectedValue(new TypeError('offline'));
    jest
      .spyOn(api, 'waitlist')
      .mockResolvedValue({ items: [null!, {} as ClientWaitlistEntry, saved] });
    await openPanel();
    await act(async () => input().onChangeText!('Anna'));
    await press(label);
    if (!confirmed) await press(t.retry);
    expect(button(label).accessibilityState?.selected).toBe(true);
    expect(write).toHaveBeenCalledTimes(1);
  },
);
it.each([
  {},
  { status: 'booked' },
  { id: 'w' },
  { id: 'other', status: 'booked' },
  { id: 'w', status: 'waiting' },
])('checks an ambiguous confirmation %j before reporting success', async (response) => {
  const send = jest
    .spyOn(api, 'respondToOffer')
    .mockResolvedValueOnce(response as ClientWaitlistEntry)
    .mockResolvedValueOnce({ ...saved, status: 'booked' });
  jest.spyOn(api, 'waitlist').mockResolvedValue({ items: [saved] });
  await show();
  const confirm = button('Confirm');
  expect(confirm.accessibilityLabel).toBe('Confirm: Studio, ' + formatDay(date, 'en') + ', 12:00');
  for (const [text] of jest.mocked(Text).mock.calls) {
    expect(text.allowFontScaling).not.toBe(false);
    expect(text.numberOfLines).toBeUndefined();
  }
  await act(async () => {
    confirm.onPress!(null!);
    confirm.onPress!(null!);
  });
  expect(send).toHaveBeenCalledTimes(1);
  expect(result).not.toHaveBeenCalled();
  await press(t.retry + ': Confirm');
  expect(result.mock.calls).toEqual([['confirm']]);
});
it('recovers a booking after an empty result without a second acceptance', async () => {
  const send = jest.spyOn(api, 'respondToOffer').mockResolvedValue({} as ClientWaitlistEntry);
  const read = jest
    .spyOn(api, 'waitlist')
    .mockResolvedValue({ items: [{ ...saved, status: 'booked' }] });
  await show();
  await press('Confirm');
  expect(read).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledTimes(1);
  expect(result.mock.calls).toEqual([['confirm']]);
});
it.each(['expiry', 'unmount', 'staff change'])(
  'ignores a late confirmation after %s',
  async (change) => {
    const pending = Promise.withResolvers<ClientWaitlistEntry>();
    jest.spyOn(api, 'respondToOffer').mockReturnValue(pending.promise);
    await show();
    await press('Confirm');
    if (change === 'expiry') await act(async () => jest.advanceTimersByTimeAsync(60000));
    else if (change === 'unmount') await act(async () => root.render(null));
    else await show({ staffName: 'Ola' });
    await act(async () => pending.resolve({ ...saved, status: 'booked' }));
    expect(result.mock.calls).toEqual(change === 'expiry' ? [['offerGone']] : []);
    expect(ended).not.toHaveBeenCalled();
  },
);
it('does not repeat a lost join when the only row is incomplete', async () => {
  const write = jest.spyOn(api, 'joinWaitlist').mockRejectedValue(new TypeError('offline'));
  jest
    .spyOn(api, 'waitlist')
    .mockResolvedValueOnce({ items: [null!] })
    .mockResolvedValueOnce({ items: [saved] });
  await openPanel();
  await act(async () => input().onChangeText!('Anna'));
  await press(label);
  await press(t.retry);
  expect(write).toHaveBeenCalledTimes(1);
  await press(t.retry);
  expect(button(label).accessibilityState?.selected).toBe(true);
});
it.each([30, 45])(
  'checks the booked slot when the service ID is missing (%i min)',
  async (durationMinutes) => {
    const send = jest.spyOn(api, 'respondToOffer').mockResolvedValue({} as ClientWaitlistEntry);
    jest.spyOn(api, 'waitlist').mockResolvedValue({ items: [] });
    jest.spyOn(api, 'appointments').mockResolvedValue({
      items: [
        {
          id: 'visit',
          status: 'confirmed',
          salon: { slug: saved.salon.slug },
          date,
          time: offer.time,
          staff: { displayName: offer.staffName },
          service: { id: 'cut', durationMinutes },
        } as ClientAppointment,
      ],
    });
    await show();
    await press('Confirm');
    expect(send).toHaveBeenCalledTimes(1);
    expect(result.mock.calls).toEqual(durationMinutes === 30 ? [['confirm']] : []);
  },
);
it.each(['waiting', 'offered', 'booked'] as const)(
  'checks the entry after an empty decline reply (%s)',
  async (status) => {
    const send = jest.spyOn(api, 'respondToOffer').mockResolvedValue({} as ClientWaitlistEntry);
    jest.spyOn(api, 'waitlist').mockResolvedValue({ items: [{ ...saved, status }] });
    await show();
    await press('Decline');
    expect(send).toHaveBeenCalledTimes(1);
    expect(result.mock.calls).toEqual(
      status === 'offered' ? [] : [[status === 'waiting' ? 'decline' : 'confirm']],
    );
  },
);
