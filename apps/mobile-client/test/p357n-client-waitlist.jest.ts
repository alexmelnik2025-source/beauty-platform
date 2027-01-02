import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Pressable, TextInput, Text } from 'react-native';
import { ClientApi, type ClientWaitlistEntry, type PublicLocation } from '../src/api';
import { formatDay } from '../src/format';
import { DICTIONARIES, fill } from '../src/i18n';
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
        salon: entry.salon as PublicLocation,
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
  needsPhone: true,
  staffName: 'Anna',
  durationMinutes: 30,
};
const entry = {
  id: 'w',
  salon: { slug: 'studio', name: 'Studio', timezone: 'Europe/Warsaw' },
  date,
  serviceId: 'cut',
  staffId: null,
  status: 'offered',
  offer,
} as ClientWaitlistEntry;
const day = formatDay(date, 'en');
const joined = fill(t.waitlist.joined, { day });

it.each([
  { scenario: 'no offers', items: [], elapsed: 0, message: joined },
  { scenario: 'last millisecond', items: [entry], elapsed: 59999, message: t.waitlist.notified },
  { scenario: 'expired during retry', items: [entry], elapsed: 60000, message: joined },
])(
  'retries only the saved status read at 320px: $scenario',
  async ({ items, elapsed, message }) => {
    const write = jest
      .spyOn(api, 'joinWaitlist')
      .mockResolvedValue({ date, status: 'waiting', alreadyWaiting: true });
    const read = jest
      .spyOn(api, 'waitlist')
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce({ items });
    await openPanel();
    await act(async () => input().onChangeText!('Anna'));
    const label = t.waitlist.wait + ': ' + day;
    await press(label);
    expect(button(label).accessibilityState?.selected).toBe(false);
    await act(async () => jest.advanceTimersByTimeAsync(elapsed));
    await press(t.retry);
    expect(write).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(2);
    expect(button(label).accessibilityState?.selected).toBe(true);
    const status = jest.mocked(Text).mock.calls.findLast(([p]) => p.role === 'status')![0];
    expect(status.children).toBe(message);
    expect(status.numberOfLines).toBeUndefined();
    expect(status.accessibilityLiveRegion).toBe('polite');
  },
);

const phone = '501 234 567';
const retry = t.retry + ': Confirm';
async function failConfirmation() {
  const send = jest
    .spyOn(api, 'respondToOffer')
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce({ ...entry, status: 'booked' });
  const check = Promise.withResolvers<Awaited<ReturnType<ClientApi['waitlist']>>>();
  const read = jest.spyOn(api, 'waitlist').mockReturnValueOnce(check.promise);
  await act(async () =>
    root.render(
      createElement(WaitlistOfferCard, {
        api,
        entry,
        t,
        locale: 'en',
        onResult: result,
        onSessionEnded: ended,
      }),
    ),
  );
  await act(async () => input().onChangeText!(phone));
  const confirm = button('Confirm');
  await press('Confirm');
  expect(read).toHaveBeenCalledTimes(1);
  expect(input().editable).toBe(false);
  expect(button('Confirm').disabled).toBe(true);
  expect(button('Decline').disabled).toBe(true);
  // A queued tap can still reach the original handler during reconciliation.
  await act(async () => {
    confirm.onPress!(null!);
  });
  expect(send).toHaveBeenCalledTimes(1);
  await act(async () => check.resolve({ items: [entry] }));
  expect(result).not.toHaveBeenCalled();
  expect(input().value).toBe(phone);
  expect(input().editable).toBe(true);
  expect(button(retry).accessibilityLabel).toBe(retry + ': Studio, ' + day + ', 12:00');
  return send;
}

it('keeps the phone and submits only once on a double retry at 320px and 200% text', async () => {
  const send = await failConfirmation();
  const action = button(retry);
  const style =
    typeof action.style === 'function' ? action.style({ pressed: false }) : action.style;
  const target = Object.assign({}, ...[style].flat().filter(Boolean));
  expect(target.minHeight).toBeGreaterThanOrEqual(44);
  expect(target.height).toBeUndefined();
  await act(async () => {
    action.onPress!(null!);
    action.onPress!(null!);
  });
  const request = [entry.id, 'confirm', '+48501234567'];
  expect(send.mock.calls).toEqual([request, request]);
  expect(result.mock.calls).toEqual([['confirm']]);
  expect(ended).not.toHaveBeenCalled();
});

it('blocks retry when the clock reaches the deadline before the countdown ticks', async () => {
  const send = await failConfirmation();
  jest.setSystemTime(Date.parse(offer.expiresAt));
  await press(retry);
  expect(send).toHaveBeenCalledTimes(1);
  expect(result.mock.calls).toEqual([['offerGone']]);
  expect(ended).not.toHaveBeenCalled();
});
