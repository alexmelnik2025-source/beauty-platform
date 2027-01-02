import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError, ClientApi, type Hold, type PromoQuote } from '../src/api';
import { formatPrice } from '../src/format';
import { pl } from '../src/locales/pl';
import { PromoCard } from '../src/screens/booking/PromoCode';
import { promoWords } from '../src/screens/booking/promoWords';
import { useHoldPromo } from '../src/screens/booking/useHoldPromo';

type Content = { children: ReactNode };
type Field = {
  value: string;
  onChangeText: (value: string) => void;
  onSubmitEditing: () => void;
  'aria-describedby'?: string;
};
type Button = Content & { accessibilityLabel: string; disabled?: boolean; onPress: () => void };
type Box = Content & { testID?: string };

let field: Field | undefined;
let error: (Content & { nativeID: string }) | undefined;
const buttons = new Map<string, Button>();
const boxes: Box[] = [];
const lines: string[] = [];

jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: unknown) => styles },
  View: (props: Box) => {
    boxes.push(props);
    return props.children;
  },
  Text: ({ children }: Content) => {
    lines.push(Array.isArray(children) ? children.join('') : String(children));
    return null;
  },
  TextInput: (props: Field) => {
    field = props;
    return null;
  },
}));
jest.mock('../src/KeyboardSafe', () => ({ KeyboardSafe: ({ children }: Content) => children }));
jest.mock('../src/ui', () => ({
  colors: {},
  Card: ({ children }: Content) => children,
  ErrorText: (props: Content & { nativeID: string }) => {
    error = props;
    return null;
  },
  Pressable: (props: Button) => {
    buttons.set(props.accessibilityLabel, props);
    return props.children;
  },
}));

const words = promoWords.pl;
const hold = { holdId: 'first', priceGrosze: 9999, currency: 'PLN' } as Hold;
const later = { ...hold, holdId: 'later', priceGrosze: 12000 };
const quote: PromoQuote = {
  code: 'FRIEND',
  referral: true,
  priceGrosze: 9999,
  discountGrosze: 1250,
  totalGrosze: 8749,
  currency: 'PLN',
  percent: null,
};
const promoQuote = jest.fn<ClientApi['promoQuote']>();
const api = Object.assign(new ClientApi('', { get: async () => null, set: async () => {} }), {
  promoQuote,
});
let root: ReturnType<typeof createRoot>;

function Summary({ selection }: { selection: Hold }) {
  const promo = useHoldPromo({
    api,
    hold: selection,
    personId: 'client',
    active: true,
    t: pl,
    locale: 'pl',
    onSessionEnded: jest.fn(),
    onHoldLost: jest.fn(),
  });
  // Keep only controls and prices from the current render.
  buttons.clear();
  lines.length = boxes.length = 0;
  field = error = undefined;
  return createElement(PromoCard, { promo, t: pl, locale: 'pl', disabled: false });
}

const show = (selection: Hold) =>
  act(async () => root.render(createElement(Summary, { selection })));
const typeCode = (code: string) => act(async () => field!.onChangeText(code));
const tap = (label: string) =>
  act(async () => {
    const button = buttons.get(label)!;
    expect(button.disabled).toBeFalsy();
    button.onPress();
  });

beforeEach(async () => {
  promoQuote.mockReset();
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
  await show(hold);
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

it.each([
  ['PROMO_NOT_FOUND', words.notFound],
  ['PROMO_EXPIRED', words.expired],
])(
  'replaces the applied price with a linked %s error after changing time',
  async (reason, message) => {
    promoQuote
      .mockResolvedValueOnce(quote)
      .mockRejectedValueOnce(new ApiError(409, 'Rejected', reason));
    await typeCode('friend');
    await tap(words.apply);
    expect(lines).toContain(words.servicePay);
    await show(later);
    expect(promoQuote).toHaveBeenLastCalledWith(later, 'FRIEND');
    expect(lines).not.toContain(words.servicePay);
    expect(buttons.has(words.remove)).toBe(false);
    expect(error?.nativeID).toBeTruthy();
    expect(error?.children).toEqual(['! ', expect.stringContaining(message)]);
    expect(field).toMatchObject({
      value: 'FRIEND',
      'aria-invalid': true,
      'aria-describedby': error?.nativeID,
      accessibilityHint: expect.stringContaining(formatPrice(12000, 'PLN', 'pl')),
    });
    await typeCode('replacement');
    expect(error).toBeUndefined();
    expect(field?.['aria-describedby']).toBeUndefined();
  },
);

it('retries the same trimmed mixed-case code once after a failed double tap', async () => {
  const request = Promise.withResolvers<PromoQuote>();
  promoQuote.mockReturnValueOnce(request.promise).mockResolvedValueOnce(quote);
  await typeCode(' \u00a0FrIeNd\t');
  const press = buttons.get(words.apply)!.onPress;
  await act(async () => {
    press();
    press();
  });
  expect(buttons.get(words.apply)?.disabled).toBe(true);
  expect(promoQuote.mock.calls).toEqual([[hold, 'FrIeNd']]);
  await act(async () => request.reject(new TypeError('offline')));
  expect(field).toMatchObject({ value: 'FrIeNd', accessibilityHint: pl.error.network });
  await act(async () => field!.onSubmitEditing());
  expect(promoQuote.mock.calls).toEqual([
    [hold, 'FrIeNd'],
    [hold, 'FrIeNd'],
  ]);
  expect(error).toBeUndefined();
  expect(field).toBeUndefined();
  expect(lines).toContain(words.title + ' FRIEND');
});

it('allows all three friend price rows to wrap on a 320px screen', async () => {
  promoQuote.mockResolvedValueOnce(quote);
  await typeCode('friend');
  await tap(words.apply);
  const prices = boxes.find((box) => box.testID === 'friend-code-price')!;
  const rows = prices.children as {
    props: { style: object | object[]; children: { props: { style: object | object[] } }[] };
  }[];
  const flatten = (style: object | object[]) =>
    Array.isArray(style) ? Object.assign({}, ...style) : style;
  expect(rows).toHaveLength(3);
  for (const { props } of rows) {
    const row = flatten(props.style);
    const label = flatten(props.children[0]!.props.style);
    expect(row.flexWrap).toBe('wrap');
    expect(label.flexShrink).toBe(1);
    expect(label.flexBasis + row.gap).toBeLessThan(320);
  }
  expect(lines.slice(-6)).toEqual([
    words.servicePrice,
    formatPrice(9999, 'PLN', 'pl'),
    words.friendDiscount,
    '−' + formatPrice(1250, 'PLN', 'pl'),
    words.servicePay,
    formatPrice(8749, 'PLN', 'pl'),
  ]);
});

it('discards a late price after removing the code during a recheck', async () => {
  const pending = Promise.withResolvers<PromoQuote>();
  promoQuote.mockResolvedValueOnce(quote).mockReturnValueOnce(pending.promise);
  await typeCode('friend');
  await tap(words.apply);
  await show(later);
  expect(lines).toContain(pl.loading);
  expect(lines).not.toContain(words.servicePay);
  await tap(words.remove);
  expect(field?.value).toBe('');
  await act(async () => pending.resolve({ ...quote, priceGrosze: 12000, totalGrosze: 10750 }));
  expect(field?.value).toBe('');
  expect(buttons.get(words.apply)?.disabled).toBe(true);
  expect(buttons.has(words.remove)).toBe(false);
  expect(lines).not.toContain(words.friendNote);
});
