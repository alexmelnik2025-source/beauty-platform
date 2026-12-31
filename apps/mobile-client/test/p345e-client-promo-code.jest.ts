import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { ClientApi, Hold, PromoQuote } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { PromoCard, PromoSheet } from '../src/screens/booking/PromoCode';
import { promoWords } from '../src/screens/booking/promoWords';
import { useHoldPromo } from '../src/screens/booking/useHoldPromo';

type Content = { children: ReactNode };
type Input = {
  value: string;
  style: object[];
  accessibilityHint?: string;
  'aria-describedby'?: string;
  onChangeText: (value: string) => void;
  onSubmitEditing: () => void;
};
type Button = Content & {
  disabled?: boolean;
  accessibilityLabel: string;
  onPress: () => void;
  style: (state: { pressed: boolean }) => object[];
};
const input = jest.fn<(props: Input) => null>(() => null);
const buttons = new Map<string, Button>();
const error = jest.fn<(props: Content & { nativeID: string }) => null>(() => null);
const lines = jest.fn<(props: Content) => null>(() => null);
const views = jest.fn(({ children }: Content & { style?: object }) => children);
const scroll = jest.fn(
  ({ children }: Content & { contentContainerStyle: { paddingHorizontal: number } }) => children,
);

jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: unknown) => styles },
  Modal: ({ children }: Content) => children,
  KeyboardAvoidingView: ({ children }: Content) => children,
  ScrollView: (props: Parameters<typeof scroll>[0]) => scroll(props),
  View: (props: Parameters<typeof views>[0]) => views(props),
  Text: (props: Content) => lines(props),
  TextInput: (props: Input) => input(props),
}));
jest.mock('../src/KeyboardSafe', () => ({
  KeyboardSafe: ({ children }: Content) => children,
  useKeyboardFooter: () => ({ inset: 0 }),
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Card: ({ children }: Content) => children,
  ErrorText: (props: Parameters<typeof error>[0]) => error(props),
  Pressable: (props: Button) => {
    buttons.set(props.accessibilityLabel, props);
    return props.children;
  },
}));

const t = DICTIONARIES.pl;
const words = promoWords.pl;
const field = () => input.mock.lastCall![0];
const applyButton = () => buttons.get(words.apply)!;
const typeCode = (value: string) => act(async () => field().onChangeText(value));
const apply = jest.fn<(code: string) => Promise<void>>();
const openSheet = () =>
  act(async () =>
    root.render(createElement(PromoSheet, { t, locale: 'pl', apply, close: jest.fn() })),
  );

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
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
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  buttons.clear();
  jest.clearAllMocks();
  apply.mockReset();
});

it('blocks both the button and keyboard for empty or whitespace-only codes', async () => {
  await openSheet();
  for (const value of ['', '  \t\u00a0']) {
    await typeCode(value);
    expect(applyButton().disabled).toBe(true);
    await act(async () => field().onSubmitEditing());
  }
  expect(apply).not.toHaveBeenCalled();
});

it('trims only the edges, preserves case and submits once before the sheet redraws', async () => {
  const request = Promise.withResolvers<void>();
  apply.mockReturnValueOnce(request.promise);
  await openSheet();
  await typeCode('  WiN ter20  ');
  expect(applyButton().disabled).toBeFalsy();
  const tap = applyButton().onPress;
  await act(async () => {
    tap();
    tap();
  });
  expect(applyButton().disabled).toBe(true);
  await typeCode('replacement');
  expect(field().value).toBe('  WiN ter20  ');
  await act(async () => field().onSubmitEditing());
  expect(apply.mock.calls).toEqual([['WiN ter20']]);
  await act(async () => request.resolve());
  expect(applyButton().disabled).toBeFalsy();
});

it('links the network error to the field, clears it on edit and allows retry', async () => {
  apply.mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(undefined);
  await openSheet();
  await typeCode('winter');
  await act(async () => field().onSubmitEditing());
  expect(field().value).toBe('winter');
  expect(field().accessibilityHint).toBe(t.error.network);
  const message = error.mock.lastCall![0];
  expect(message.children).toEqual(['! ', t.error.network]);
  expect(message.nativeID).toBeTruthy();
  expect(field()['aria-describedby']).toBe(message.nativeID);
  expect(applyButton().disabled).toBeFalsy();
  await typeCode('winter2');
  expect(field()).toMatchObject({
    'aria-invalid': false,
    'aria-describedby': undefined,
    accessibilityHint: undefined,
  });
  await act(async () => applyButton().onPress());
  expect(apply.mock.calls).toEqual([['winter'], ['winter2']]);
});

it.each(['success', 'failure'])(
  'ignores a late %s while checking the replacement code',
  async (outcome) => {
    const old = Promise.withResolvers<PromoQuote>();
    const current = Promise.withResolvers<PromoQuote>();
    const promoQuote = jest
      .fn<ClientApi['promoQuote']>()
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(current.promise);
    const hold = { holdId: 'hold' } as Hold;
    function Booking() {
      const promo = useHoldPromo({
        api: { promoQuote } as unknown as ClientApi,
        hold,
        personId: 'client',
        active: true,
        t,
        locale: 'pl',
        onSessionEnded: jest.fn(),
        onHoldLost: jest.fn(),
      });
      return createElement(PromoCard, { promo, t, locale: 'pl', disabled: false });
    }
    await act(async () => root.render(createElement(Booking)));
    await typeCode(' old ');
    await act(async () => applyButton().onPress());
    await typeCode(' New ');
    expect(applyButton().disabled).toBeFalsy();
    await act(async () => field().onSubmitEditing());
    expect(promoQuote.mock.calls).toEqual([
      [hold, 'old'],
      [hold, 'New'],
    ]);
    const quote = {
      currency: 'PLN',
      priceGrosze: 10000,
      discountGrosze: 2000,
      totalGrosze: 8000,
      percent: 20,
    };
    await act(async () => {
      if (outcome === 'success') old.resolve({ ...quote, code: 'OLD' });
      else old.reject(new TypeError('offline'));
    });
    expect(field().value).toBe(' New ');
    expect(applyButton().disabled).toBe(true);
    expect(error).not.toHaveBeenCalled();
    expect(buttons.has(words.remove)).toBe(false);
    await act(async () => current.resolve({ ...quote, code: 'NEW' }));
    expect(buttons.has(words.remove)).toBe(true);
    expect(lines.mock.calls.map(([p]) => p.children)).toContainEqual([words.title, ' ', 'NEW']);
  },
);

it('allows the field and button to wrap in a scrollable 320px sheet at 200% font scale', async () => {
  await openSheet();
  const available = 320 - 2 * scroll.mock.lastCall![0].contentContainerStyle.paddingHorizontal;
  const row = views.mock.calls.find(
    ([p]) =>
      Array.isArray(p.children) && p.children[0]?.props?.onChangeText === field().onChangeText,
  )![0];
  expect(row.style).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
  const inputStyle = Object.assign({}, ...field().style);
  expect(inputStyle).toMatchObject({ flexShrink: 1, minWidth: 0 });
  expect(inputStyle.flexBasis).toBeLessThanOrEqual(available);
  expect(inputStyle.minHeight).toBeGreaterThanOrEqual(inputStyle.fontSize * 2);
  expect(inputStyle.height).toBeUndefined();
  const button = Object.assign({}, ...applyButton().style({ pressed: false }));
  expect(button.maxWidth).toBe('100%');
  expect(button.height).toBeUndefined();
  const label = lines.mock.calls.find(([p]) => p.children === words.apply)![0];
  expect(label).not.toHaveProperty('numberOfLines');
  expect(label).not.toHaveProperty('allowFontScaling', false);
});
