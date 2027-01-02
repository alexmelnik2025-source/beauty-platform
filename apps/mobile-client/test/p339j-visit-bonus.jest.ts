import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, Fragment, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Pressable, Text } from 'react-native';
import { formatPrice } from '../src/format';
import { DICTIONARIES } from '../src/i18n';
import { ApiError, ClientApi, type Hold, type ClientAppointment } from '../src/api';
import { VisitBonus, selectVisitBonus } from '../src/screens/booking/VisitBonus';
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
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});
const hold = { holdId: 'first', holdToken: 'one' } as Hold;
const onSelect = jest.fn<() => Promise<void>>();
const onSessionEnded = jest.fn();
const show = (props: Partial<Parameters<typeof VisitBonus>[0]> = {}) =>
  act(async () =>
    root.render(
      createElement(VisitBonus, {
        api,
        hold,
        selected: 0,
        disabled: false,
        t: DICTIONARIES.en,
        locale: 'en',
        onSelect,
        onSessionEnded,
        ...props,
      }),
    ),
  );

it('does not expire a guest session or display a previous choice', async () => {
  jest.restoreAllMocks();
  await show();
  expect(onSessionEnded).not.toHaveBeenCalled();
  await show({ selected: 1200 });
  expect(Pressable).not.toHaveBeenCalled();
});

it('never renders the previous salon quote while switching to a zero balance', async () => {
  jest
    .spyOn(api, 'visitBonus')
    .mockResolvedValueOnce({ availableGrosze: 2500 })
    .mockResolvedValue({ availableGrosze: 0 });
  await show();
  expect(Pressable).toHaveBeenCalled();
  jest.mocked(Pressable).mockClear();
  await show({ hold: { ...hold, holdId: 'second', holdToken: 'two' } });
  expect(Pressable).not.toHaveBeenCalled();
});

it.each([
  ['EUR', '€25.00'],
  ['PLN', formatPrice(2500, 'PLN', 'en')],
])('names the bonuses of a salon in %s in its own money', async (currency, sum) => {
  jest.spyOn(api, 'visitBonus').mockResolvedValue({ availableGrosze: 2500 });
  await show({ currency, selected: 2500 });
  expect(jest.mocked(Pressable).mock.calls.at(-1)![0].accessibilityLabel).toContain(sum);
  await show({ hold: undefined, currency, paid: 2500 });
  expect(jest.mocked(Text).mock.calls.at(-1)![0].children).toContain(sum);
});

it('ignores a late session error after leaving the booking', async () => {
  let reject!: (e: Error) => void;
  jest.spyOn(api, 'visitBonus').mockReturnValue(
    new Promise((_, fail) => {
      reject = fail;
    }),
  );
  await show();
  await act(async () => root.render(null));
  await act(async () => reject(new ApiError(401, 'expired')));
  expect(onSessionEnded).not.toHaveBeenCalled();
});

it('keeps the cancellation label readable and handles a double tap once', async () => {
  jest
    .mocked(Pressable)
    .mockImplementation(({ children }) => createElement(Fragment, null, children as ReactNode));
  await show({ selected: 2500 });
  const button = jest.mocked(Pressable).mock.calls.at(-1)![0];
  expect(button.accessibilityLabel).toMatch(/^Remove bonuses · .*25/);
  expect(jest.mocked(Text).mock.calls.at(-1)![0].numberOfLines).toBeUndefined();
  await act(async () => {
    button.onPress!(null!);
    button.onPress!(null!);
  });
  expect(onSelect).toHaveBeenCalledTimes(1);
  expect(onSelect).toHaveBeenCalledWith(0, false);
});

const visit = {
  id: 'a',
  status: 'confirmed',
  start: '2099-01-01T10:00:00Z',
  salon: { slug: 'first' },
  reservedBonusGrosze: 0,
  paidBonusGrosze: 0,
  availableBonusGrosze: 2500,
} as ClientAppointment;
it.each([
  { salon: { slug: 'other' } },
  { reservedBonusGrosze: undefined },
  { paidBonusGrosze: -1 },
  { availableBonusGrosze: '2500' },
])('rejects an inconsistent refresh before retrying %j', async (partial) => {
  jest.spyOn(api, 'appointment').mockResolvedValue({ ...visit, ...partial } as ClientAppointment);
  const write = jest.spyOn(api, 'reserveBonus').mockResolvedValue(visit);
  await expect(selectVisitBonus(api, visit, 2500, true)).rejects.toThrow(TypeError);
  expect(write).not.toHaveBeenCalled();
});

it('offers only a retry for an incomplete quote and loads the amount once', async () => {
  const request = jest
    .spyOn(api, 'visitBonus')
    .mockResolvedValueOnce({} as { availableGrosze: number })
    .mockResolvedValueOnce({ availableGrosze: 2500 });
  await show();
  const retry = jest.mocked(Pressable).mock.calls.at(-1)![0];
  expect(retry.accessibilityLabel).toBe(DICTIONARIES.en.retry);
  await act(async () => {
    retry.onPress!(null!);
    retry.onPress!(null!);
  });
  expect(request).toHaveBeenCalledTimes(2);
  expect(jest.mocked(Pressable).mock.calls.at(-1)![0].accessibilityLabel).toMatch(
    /^Pay with bonuses .*25/,
  );
  expect(onSelect).not.toHaveBeenCalled();
});
