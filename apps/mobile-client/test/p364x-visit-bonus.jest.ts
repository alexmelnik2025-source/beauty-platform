import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Pressable, type GestureResponderEvent } from 'react-native';
import { ClientApi, type Hold } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { VisitBonus } from '../src/screens/booking/VisitBonus';

jest.mock('react-native', () => ({
  AccessibilityInfo: { announceForAccessibility: jest.fn() },
  Platform: { OS: 'ios', select: (options: { default: unknown }) => options.default },
  StyleSheet: { create: (s: unknown) => s },
  View: ({ children }: { children: ReactNode }) => children,
  Text: () => null,
  Pressable: jest.fn(() => null),
}));

let root: ReturnType<typeof createRoot>;
const api = new ClientApi('', { get: async () => null, set: async () => {} });
const onSelect = jest.fn<(amount: number, retry: boolean) => void>();
const button = () => jest.mocked(Pressable).mock.calls.at(-1)![0];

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

async function show(
  priceGrosze: number,
  quote: { availableGrosze: number; tier?: string },
  fit?: (amount: number) => number,
) {
  jest.spyOn(api, 'visitBonus').mockResolvedValue(quote);
  await act(async () =>
    root.render(
      createElement(VisitBonus, {
        api,
        hold: { holdId: 'visit', priceGrosze } as Hold,
        selected: 0,
        disabled: false,
        t: DICTIONARIES.pl,
        locale: 'pl',
        onSelect,
        onSessionEnded: jest.fn(),
        fit,
      }),
    ),
  );
}

it.each([0, Number.MAX_SAFE_INTEGER + 1])(
  'rejects a quote of %s before applying a price limit',
  async (availableGrosze) => {
    const fit = jest.fn(() => 100);
    await show(100, { availableGrosze }, fit);
    expect(fit).not.toHaveBeenCalled();
    if (!availableGrosze) expect(Pressable).not.toHaveBeenCalled();
    else expect(button().accessibilityLabel).toBe(DICTIONARIES.pl.retry);
  },
);

it('ignores an unknown tier and announces the exact last grosz of a large quote', async () => {
  await show(Number.MAX_SAFE_INTEGER, { availableGrosze: Number.MAX_SAFE_INTEGER, tier: 'future' });
  expect(button().accessibilityLabel?.replace(/\s/g, ' ')).toBe(
    'Zapłać bonusami 90 071 992 547 409,91 zł',
  );
});

it('offers no bonus payment for a free hold', async () => {
  await show(0, { availableGrosze: 100 });
  expect(Pressable).not.toHaveBeenCalled();
});

it.each([
  { fit: undefined, sum: '12,35' },
  { fit: (amount: number) => Math.floor(amount / 2), sum: '6,17' },
])('limits the selection to the hold price and announces $sum PLN', async ({ fit, sum }) => {
  await show(1235, { availableGrosze: 5000 }, fit);
  expect(button().accessibilityLabel?.replace(/\s/g, ' ')).toBe('Zapłać bonusami ' + sum + ' zł');
  await act(async () => {
    button().onPress!({} as GestureResponderEvent);
  });
  expect(onSelect).toHaveBeenCalledWith(1235, false);
});
