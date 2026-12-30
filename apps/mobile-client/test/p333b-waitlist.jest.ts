import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Pressable, Switch, TextInput, Text } from 'react-native';
import { ClientApi, type ClientWaitlistEntry, type PublicLocation } from '../src/api';
import { formatDay } from '../src/format';
import { waitlistWords } from '../src/screens/waitlistWords';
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
        days: new Map([
          [date, full],
          ['2027-02-30', full],
          ['2027-01-16', { ...full, slots: [{ time: '13:xx' }] }],
        ]),
      }),
    ),
  );
  await press(t.waitlist.open);
}
const label = t.waitlist.wait + ': ' + formatDay(date, 'en');
it('offers only reliable days in a limited window at 320px and 200% text', async () => {
  await openPanel();
  const toggle = jest.mocked(Switch).mock.lastCall![0];
  expect(toggle.accessibilityLabel).toBe(waitlistWords.en.toggle);
  jest.mocked(Pressable).mockClear();
  await act(async () => toggle.onValueChange!(true));
  expect(
    controls()
      .filter((p) => p.accessibilityLabel?.startsWith(t.waitlist.wait + ':'))
      .map((p) => p.accessibilityLabel),
  ).toEqual([label]);
  expect(button(label).accessibilityRole).toBe('button');
  expect(input().accessibilityLabel).toBe(t.book.name);
});
it('does not repeat a join after leaving during recovery from an empty response', async () => {
  const write = jest.spyOn(api, 'joinWaitlist').mockResolvedValue('' as never);
  const pending = Promise.withResolvers<{ items: ClientWaitlistEntry[] }>();
  const read = jest.spyOn(api, 'waitlist').mockReturnValue(pending.promise);
  await openPanel();
  await act(async () => input().onChangeText!('Anna'));
  await press(label);
  expect(button(label).accessibilityState?.selected).toBe(false);
  await press(t.retry);
  expect(read).toHaveBeenCalledTimes(1);
  await act(async () => root.render(null));
  await act(async () => pending.resolve({ items: [] }));
  expect(write).toHaveBeenCalledTimes(1);
});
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
  salon: { name: string; timezone?: string } = { name: 'Studio', timezone: 'Europe/Warsaw' },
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
it.each([
  { time: '' },
  { date: '2027-02-30' },
  { expiresAt: '' },
  { expiresAt: '2027-01-14T10:00:00Z' },
])('hides an unusable offer %j', async (changes) => {
  await show(changes);
  expect(controls()).toHaveLength(0);
  expect(result.mock.calls).toEqual([['offerGone']]);
});
it('ignores a late response when the offered time changes under the same deadline', async () => {
  const pending = Promise.withResolvers<ClientWaitlistEntry>();
  const send = jest.spyOn(api, 'respondToOffer').mockReturnValue(pending.promise);
  await show();
  const confirm = button('Confirm');
  await act(async () => {
    confirm.onPress!(null!);
    button('Decline').onPress!(null!);
  });
  expect(send).toHaveBeenCalledTimes(1);
  await show({ time: '13:00' });
  await act(async () => pending.resolve({ status: 'booked' } as ClientWaitlistEntry));
  expect(result).not.toHaveBeenCalled();
  expect(button('Confirm').disabled).not.toBe(true);
  expect(button('Confirm').accessibilityLabel).toMatch(/^Confirm: Studio, .+, 13:00$/);
});
it('stops recovery after leaving and keeps the full accessible labels at 320px and 200% text', async () => {
  const pending = Promise.withResolvers<{ items: ClientWaitlistEntry[] }>();
  jest.spyOn(api, 'respondToOffer').mockRejectedValue(new TypeError('offline'));
  const read = jest.spyOn(api, 'waitlist').mockReturnValue(pending.promise);
  const visits = jest.spyOn(api, 'appointments');
  await show();
  expect(controls().map((p) => p.accessibilityLabel)).toEqual(
    ['Confirm', 'Decline'].map(
      (action) => action + ': Studio, ' + formatDay(date, 'en') + ', 12:00',
    ),
  );
  for (const [p] of jest.mocked(Text).mock.calls) {
    expect(p.allowFontScaling).not.toBe(false);
    expect(p.numberOfLines).toBeUndefined();
  }
  await press('Confirm');
  expect(read).toHaveBeenCalledTimes(1);
  await act(async () => root.render(null));
  await act(async () => pending.resolve({ items: [] }));
  expect(visits).not.toHaveBeenCalled();
  expect(result).not.toHaveBeenCalled();
  expect(ended).not.toHaveBeenCalled();
});

it('keeps a valid time actionable when the salon omits its timezone', async () => {
  await show({}, { name: 'Studio' });
  expect(button('Confirm').accessibilityLabel).toContain('Studio');
  expect(button('Decline').accessibilityLabel).toContain('12:00');
});
