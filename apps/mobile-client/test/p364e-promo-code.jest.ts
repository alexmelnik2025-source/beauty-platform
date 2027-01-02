import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError, type ClientApi, type Hold, type PromoQuote } from '../src/api';
import { pl } from '../src/locales/pl';
import { PromoCard } from '../src/screens/booking/PromoCode';
import { promoWords } from '../src/screens/booking/promoWords';
import { useHoldPromo } from '../src/screens/booking/useHoldPromo';

type Input = {
  value: string;
  accessibilityHint?: string;
  'aria-invalid': boolean;
  onChangeText: (value: string) => void;
  onSubmitEditing: () => void;
};
type Button = { disabled?: boolean; onPress: () => void };
let field: Input;
let button: Button;
const content = ({ children }: { children: ReactNode }) => children;
jest.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  StyleSheet: { create: (styles: unknown) => styles },
  View: (props: Parameters<typeof content>[0]) => content(props),
  Text: () => null,
  TextInput: (props: Input) => {
    field = props;
    return null;
  },
}));
jest.mock('../src/KeyboardSafe', () => ({
  KeyboardSafe: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Card: ({ children }: { children: ReactNode }) => children,
  ErrorText: () => null,
  Pressable: (props: Button) => {
    button = props;
    return null;
  },
}));

const hold = { holdId: 'slot', currency: 'PLN', priceGrosze: 8000 } as Hold;
const quote: PromoQuote = {
  code: 'WIN20',
  currency: 'PLN',
  priceGrosze: 8000,
  discountGrosze: 1600,
  totalGrosze: 6400,
  percent: 20,
};
const promoQuote = jest.fn<ClientApi['promoQuote']>();
const onSessionEnded = jest.fn();
const onHoldLost = jest.fn();
let promo: ReturnType<typeof useHoldPromo>;
let root: ReturnType<typeof createRoot>;

function Booking({ active }: { active: boolean }) {
  promo = useHoldPromo({
    api: { promoQuote } as unknown as ClientApi,
    hold,
    personId: 'client',
    active,
    t: pl,
    locale: 'pl',
    onSessionEnded,
    onHoldLost,
  });
  return active ? createElement(PromoCard, { promo, t: pl, locale: 'pl', disabled: false }) : null;
}
const show = (active: boolean) => act(async () => root.render(createElement(Booking, { active })));
const enter = (value: string) => act(async () => field.onChangeText(value));
const submit = () => act(async () => field.onSubmitEditing());

beforeEach(async () => {
  jest.resetAllMocks();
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
  await show(true);
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

it.each([
  ['PROMO_NOT_FOUND', promoWords.pl.notFound],
  ['PROMO_EXPIRED', promoWords.pl.expired],
  ['PROMO_USED', promoWords.pl.used],
])('clears %s when erased and accepts a corrected code only once', async (reason, message) => {
  promoQuote
    .mockRejectedValueOnce(new ApiError(409, 'Rejected', reason))
    .mockResolvedValueOnce(quote);
  await enter(' bad ');
  await submit();
  expect(field).toMatchObject({ value: 'bad', 'aria-invalid': true, accessibilityHint: message });
  expect(promo.quote).toBeNull();
  for (const empty of ['', ' \t\u00a0']) {
    await enter(empty);
    expect(field['aria-invalid']).toBe(false);
    expect(field.accessibilityHint).toBeUndefined();
    expect(button.disabled).toBe(true);
    await submit();
  }
  await enter('\u00a0WiN20  ');
  expect(button.disabled).toBeFalsy();
  await act(async () => {
    button.onPress();
    field.onSubmitEditing();
  });
  expect(promoQuote.mock.calls).toEqual([
    [hold, 'bad'],
    [hold, 'WiN20'],
  ]);
  expect(promo.applied).toBe('WIN20');
  expect(promo.quote?.totalGrosze).toBe(6400);
});

it.each(['price', 'expired', 'session', 'hold'])(
  'ignores a late %s after leaving the summary with the same hold',
  async (outcome) => {
    const request = Promise.withResolvers<PromoQuote>();
    promoQuote.mockReturnValueOnce(request.promise).mockResolvedValueOnce(quote);
    await enter('WiN20');
    await submit();
    expect(button.disabled).toBe(true);
    await show(false);
    await act(async () => {
      if (outcome === 'price') request.resolve(quote);
      else if (outcome === 'session') request.reject(new ApiError(401, 'Unauthorized'));
      else
        request.reject(
          new ApiError(409, 'Rejected', outcome === 'hold' ? 'HOLD_EXPIRED' : 'PROMO_EXPIRED'),
        );
    });
    await show(true);
    expect(onSessionEnded).not.toHaveBeenCalled();
    expect(onHoldLost).not.toHaveBeenCalled();
    expect(promo).toMatchObject({ checking: false, quote: null, problem: '', code: 'WiN20' });
    await submit();
    expect(promoQuote).toHaveBeenCalledTimes(2);
    expect(promo.quote?.totalGrosze).toBe(6400);
  },
);

it.each<[string, Error | Partial<PromoQuote>]>([
  ['offline', new TypeError('offline')],
  ['negative total', { ...quote, totalGrosze: -1 }],
  ['inconsistent discount', { ...quote, discountGrosze: 100 }],
  ['missing discount', { ...quote, discountGrosze: undefined }],
])('keeps the code editable after %s and retries without retyping', async (_, result) => {
  if (result instanceof Error) promoQuote.mockRejectedValueOnce(result);
  else promoQuote.mockResolvedValueOnce(result as PromoQuote);
  promoQuote.mockResolvedValueOnce(quote);
  await enter(' WiN20 ');
  await submit();
  expect(promo.quote).toBeNull();
  expect(field).toMatchObject({ value: 'WiN20', accessibilityHint: pl.error.network });
  expect(button.disabled).toBeFalsy();
  await act(async () => button.onPress());
  expect(promoQuote.mock.calls).toEqual([
    [hold, 'WiN20'],
    [hold, 'WiN20'],
  ]);
  expect(promo.problem).toBe('');
  expect(promo.quote?.totalGrosze).toBe(6400);
});
