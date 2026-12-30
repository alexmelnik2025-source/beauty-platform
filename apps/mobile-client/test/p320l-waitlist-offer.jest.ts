import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Pressable, Text } from 'react-native';
import { ApiError, ClientApi, type ClientWaitlistEntry, type Locale } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { WaitlistOfferCard } from '../src/screens/WaitlistOfferCard';
import { waitlistOfferWords } from '../src/screens/waitlistOfferWords';

jest.mock('react-native', () => ({
  Platform: { OS: 'android', select: (choices: { default: unknown }) => choices.default },
  Keyboard: { dismiss: jest.fn() },
  StyleSheet: { create: (s: unknown) => s },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: ({ children }: { children: ReactNode }) => children,
  Text: jest.fn(() => null),
  TextInput: jest.fn(() => null),
  Pressable: jest.fn(() => null),
}));
let root: ReturnType<typeof createRoot>;
const api = new ClientApi('', { get: async () => null, set: async () => {} });
beforeEach(() => {
  jest.useFakeTimers({ now: Date.parse('2027-01-14T10:00:00Z') });
  jest.clearAllMocks();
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
  jest.useRealTimers();
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});
const result = jest.fn();
const offer = {
  date: '2027-01-15',
  time: '12:00',
  expiresAt: '2027-01-14T10:05:00Z',
  staffName: 'Anna',
  durationMinutes: 30,
  needsPhone: false,
};
const entry = {
  id: 'w',
  salon: { name: 'Studio', timezone: 'Europe/Warsaw' },
  offer,
} as ClientWaitlistEntry;
const show = (data = entry, locale: Locale = 'en') =>
  act(async () =>
    root.render(
      createElement(WaitlistOfferCard, {
        entry: data,
        locale,
        t: DICTIONARIES[locale],
        api,
        onResult: result,
        onSessionEnded: jest.fn(),
      }),
    ),
  );
const controls = () =>
  jest
    .mocked(Pressable)
    .mock.calls.slice(-2)
    .map(([props]) => props);
const tap = (index = 0) => controls()[index]!.onPress!(null!);
const countdown = () =>
  jest.mocked(Text).mock.calls.findLast(([p]) => p.accessibilityLiveRegion === 'polite')![0]
    .children;
const advance = (minutes: number) =>
  act(async () => {
    jest.advanceTimersByTime(minutes * 60000);
  });

it.each([null, { ...offer, expiresAt: '' }, { ...offer, expiresAt: '2027-01-14T10:00:00Z' }])(
  'removes an unavailable offer %j without actions',
  async (data) => {
    await show({ ...entry, offer: data } as ClientWaitlistEntry);
    expect(controls()).toHaveLength(0);
    expect(result.mock.calls).toEqual([['offerGone']]);
  },
);

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'keeps multiline labels and countdown in %s at 320px and 200%%',
  async (locale) => {
    await show({ ...entry, offer: { ...offer, staffName: '' } }, locale);
    const words = waitlistOfferWords[locale];
    expect(controls().map((p) => p.accessibilityLabel)).toEqual(
      [words.confirm, words.decline].map((label) =>
        expect.stringMatching(new RegExp('^' + label + ': Studio, .+, 12:00$')),
      ),
    );
    for (const minutes of [5, 2, 1]) {
      expect([countdown()].flat().join('')).toBe(words.offerLeft.replace('{min}', String(minutes)));
      if (minutes > 1) await advance(minutes === 5 ? 3 : 1);
    }
    for (const [props] of jest.mocked(Text).mock.calls) {
      expect(props.numberOfLines).toBeUndefined();
      expect(props.allowFontScaling).not.toBe(false);
      expect(props.style).not.toEqual(expect.objectContaining({ height: expect.any(Number) }));
    }
  },
);

it('does not claim a slot taken by someone else', async () => {
  jest.spyOn(api, 'respondToOffer').mockRejectedValue(new ApiError(409, 'taken', 'OFFER_GONE'));
  jest.spyOn(api, 'waitlist').mockResolvedValue({ items: [] });
  jest.spyOn(api, 'appointments').mockResolvedValue({ items: [] });
  await show();
  await act(async () => tap());
  expect(api.appointments).toHaveBeenCalledWith('upcoming');
  expect(result.mock.calls).toEqual([['offerGone']]);
});

it('locks both actions during submission and retries a failed decline once', async () => {
  const send = jest
    .spyOn(api, 'respondToOffer')
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce(entry);
  await show();
  await act(async () => {
    tap(1);
    tap(1);
    tap();
  });
  expect(send).toHaveBeenCalledTimes(1);
  expect(result).not.toHaveBeenCalled();
  expect(controls()[1]!.accessibilityLabel).toContain(DICTIONARIES.en.retry + ': Decline');
  await act(async () => tap(1));
  expect(send.mock.calls).toEqual([
    ['w', 'decline', undefined],
    ['w', 'decline', undefined],
  ]);
  expect(result.mock.calls).toEqual([['decline']]);
});

it('ignores a confirmation arriving after expiry', async () => {
  let finish!: (value: ClientWaitlistEntry) => void;
  const send = jest.spyOn(api, 'respondToOffer').mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await show({ ...entry, offer: { ...offer, expiresAt: '2027-01-14T10:00:01Z' } });
  await act(async () => {
    tap();
    tap();
  });
  expect(send).toHaveBeenCalledTimes(1);
  expect(controls().map((p) => p.disabled)).toEqual([true, true]);
  await act(async () => {
    jest.advanceTimersByTime(1000);
    finish({ ...entry, status: 'booked' });
  });
  expect(result.mock.calls).toEqual([['offerGone']]);
});
