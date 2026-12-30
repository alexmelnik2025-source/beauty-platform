import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Pressable, Switch, TextInput, Text } from 'react-native';
import { ApiError, ClientApi, type ClientWaitlistEntry, type PublicLocation } from '../src/api';
import { formatDay } from '../src/format';
import { waitlistWords } from '../src/screens/waitlistWords';
import { DICTIONARIES } from '../src/i18n';
import { WaitlistPanel } from '../src/screens/WaitlistPanel';

jest.mock('react-native', () => ({
  Platform: { OS: 'android', select: (choices: { default: unknown }) => choices.default },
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
const joined = { date, status: 'waiting', alreadyWaiting: false } as const;
const messages = () => jest.mocked(Text).mock.calls.map(([p]) => p.children);
async function open(
  locale: 'en' | 'pl' | 'uk' | 'ru' = 'en',
  days: React.ComponentProps<typeof WaitlistPanel>['days'] = new Map([[date, full]]),
) {
  await act(async () =>
    root.render(
      createElement(WaitlistPanel, {
        api,
        locale,
        t: DICTIONARIES[locale],
        salon: { slug: 'studio' } as PublicLocation,
        serviceId: 'cut',
        signedIn: true,
        duration: 30,
        days,
      }),
    ),
  );
  await press(DICTIONARIES[locale].waitlist.open);
}
const enterName = () => act(async () => input().onChangeText!(' Anna '));

it('shows the empty state without offering a date', async () => {
  await open('en', new Map());
  expect(messages()).toContain(t.waitlist.noFullDays);
  expect(button(t.waitlist.wait + ':')).toBeUndefined();
});

it('skips missing availability without losing a fully booked neighbour', async () => {
  await open(
    'en',
    new Map([
      [date, full],
      ['2027-01-16', { durationMinutes: 30 } as typeof full],
      ['2027-01-17', { durationMinutes: 30, slots: [{}] } as typeof full],
    ]),
  );
  expect(button(t.waitlist.wait + ': ' + formatDay(date, 'en'))).toBeDefined();
  await act(async () => jest.mocked(Switch).mock.lastCall![0].onValueChange!(true));
  for (const invalid of ['2027-01-16', '2027-01-17']) {
    expect(button(t.waitlist.wait + ': ' + formatDay(invalid, 'en'))).toBeUndefined();
  }
});

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'labels the window and handles a taken slot in %s',
  async (locale) => {
    const d = DICTIONARIES[locale];
    const words = waitlistWords[locale];
    const send = jest
      .spyOn(api, 'joinWaitlist')
      .mockRejectedValueOnce(new ApiError(409, 'taken', 'SLOT_TAKEN'))
      .mockResolvedValue(joined);
    await open(locale);
    const toggle = jest.mocked(Switch).mock.lastCall![0];
    expect(toggle.accessibilityLabel).toBe(words.toggle);
    expect(messages()).toContain(words.lead);
    expect(words.lead).toContain(
      { pl: '30 minut', en: '30 minutes', uk: '30 хвилин', ru: '30 минут' }[locale],
    );
    await act(async () => toggle.onValueChange!(true));
    expect(button(words.from).accessibilityValue?.text).toBe('12:00');
    expect(button(words.to).accessibilityValue?.text).toBe('19:00');
    const label = d.waitlist.wait + ': ' + formatDay(date, locale);
    expect(button(label).accessibilityRole).toBe('button');
    expect(input().accessibilityLabel).toBe(d.book.name);
    await press(label);
    expect(input().accessibilityHint).toBe(d.waitlist.nameNeeded);
    expect(send).not.toHaveBeenCalled();
    await enterName();
    await press(label);
    expect(messages()).toContain(d.visit.slotTaken);
    expect(button(label).accessibilityState?.selected).toBe(false);
    await press(label);
    expect(send).toHaveBeenLastCalledWith('studio', {
      date,
      serviceId: 'cut',
      name: 'Anna',
      locale,
      windowFrom: '12:00',
      windowTo: '19:00',
    });
    expect(button(label).accessibilityState?.selected).toBe(true);
    expect(messages()).toContain(d.waitlist.joined.replace('{day}', formatDay(date, locale)));
  },
);

it.each(['cancelled', 'waiting'] as const)(
  'reconciles a lost response against a %s entry before retrying',
  async (status) => {
    const send = jest
      .spyOn(api, 'joinWaitlist')
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValue(joined);
    const read = jest.spyOn(api, 'waitlist').mockResolvedValue({
      items: [
        {
          salon: { slug: 'studio' },
          serviceId: 'cut',
          staffId: null,
          date,
          status,
        } as ClientWaitlistEntry,
      ],
    });
    await open();
    await enterName();
    await press(t.waitlist.wait);
    expect(messages()).toContain(t.error.network);
    expect(input().value).toBe(' Anna ');
    await act(async () => {
      const retry = button(t.retry);
      retry.onPress!(null!);
      retry.onPress!(null!);
    });
    expect(read).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(status === 'cancelled' ? 2 : 1);
    expect(button(t.waitlist.wait).accessibilityState?.selected).toBe(true);
  },
);

it('locks the form immediately on a double tap and marks the saved day', async () => {
  let finish!: (result: typeof joined) => void;
  const send = jest.spyOn(api, 'joinWaitlist').mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await open();
  await enterName();
  await act(async () => {
    const day = button(t.waitlist.wait);
    day.onPress!(null!);
    day.onPress!(null!);
  });
  expect(send).toHaveBeenCalledTimes(1);
  expect(button(t.waitlist.wait).accessibilityState).toMatchObject({ busy: true, disabled: true });
  expect(input().editable).toBe(false);
  await act(async () => finish(joined));
  expect(button(t.waitlist.wait).accessibilityState).toMatchObject({
    selected: true,
    busy: false,
    disabled: false,
  });
  await press(t.waitlist.wait);
  expect(send).toHaveBeenCalledTimes(1);
});

it('cancels the retry before a second write when leaving during the status check', async () => {
  const send = jest.spyOn(api, 'joinWaitlist').mockRejectedValue(new TypeError('offline'));
  let finish!: () => void;
  const read = jest.spyOn(api, 'waitlist').mockReturnValue(
    new Promise((resolve) => {
      finish = () => resolve({ items: [] });
    }),
  );
  await open();
  await enterName();
  await press(t.waitlist.wait);
  await press(t.retry);
  expect(read).toHaveBeenCalledTimes(1);
  await act(async () => root.render(null));
  await act(async () => finish());
  expect(send).toHaveBeenCalledTimes(1);
});
