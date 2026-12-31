import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { AccessibilityInfo, Platform } from 'react-native';
import { ApiError, ClientApi, type Hold, type PromoQuote } from '../src/api';
import { pl } from '../src/locales/pl';
import { useAnnounceSelection } from '../src/screens/booking/useAnnounceSelection';
import { useHoldPromo } from '../src/screens/booking/useHoldPromo';

jest.mock('react-native', () => ({
  AccessibilityInfo: { announceForAccessibility: jest.fn() },
  Platform: { OS: 'ios' },
}));

const hold = {
  holdId: 'first',
  holdToken: 'first-token',
  time: '10:00',
  serviceName: 'Cut',
  priceGrosze: 8000,
  currency: 'PLN',
} as Hold;
const quote: PromoQuote = {
  code: 'WINTER',
  currency: 'PLN',
  priceGrosze: 8000,
  discountGrosze: 1250,
  percent: null,
  totalGrosze: 6750,
};

const promoQuote = jest.fn<ClientApi['promoQuote']>();
const api = Object.assign(new ClientApi('', { get: async () => null, set: async () => {} }), {
  promoQuote,
});
const onSessionEnded = jest.fn();
const onHoldLost = jest.fn();
let root: ReturnType<typeof createRoot>;
let promo: ReturnType<typeof useHoldPromo>;

function Summary({ personId }: { personId: string }) {
  promo = useHoldPromo({
    api,
    hold,
    personId,
    active: true,
    t: pl,
    locale: 'pl',
    onSessionEnded,
    onHoldLost,
  });
  return null;
}

function Selection({ value }: { value: string }) {
  useAnnounceSelection(value);
  return null;
}

const show = (personId: string) =>
  act(async () => root.render(createElement(Summary, { personId })));
const select = (value: string) => act(async () => root.render(createElement(Selection, { value })));

async function startCheck() {
  let resolve!: (value: PromoQuote) => void;
  let reject!: (error: ApiError) => void;
  promoQuote.mockReturnValueOnce(
    new Promise<PromoQuote>((done, fail) => {
      resolve = done;
      reject = fail;
    }),
  );
  await act(async () => promo.change('WINTER'));
  await act(async () => promo.apply());
  expect(promo.checking).toBe(true);
  return { resolve, reject };
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.useFakeTimers();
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
  Object.assign(Platform, { OS: 'ios' });
});

afterEach(async () => {
  await act(async () => root.unmount());
  jest.useRealTimers();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

it.each([
  new ApiError(401, 'Unauthorized', 'UNAUTHORIZED'),
  new ApiError(409, 'Lost', 'HOLD_EXPIRED'),
])('ignores a late $code after leaving the summary', async (error) => {
  await show('anna');
  const pending = await startCheck();
  await act(async () => root.render(null));
  await act(async () => pending.reject(error));
  expect(onSessionEnded).not.toHaveBeenCalled();
  expect(onHoldLost).not.toHaveBeenCalled();
});

it('keeps the new client waiting for their own quote when the old one arrives', async () => {
  await show('anna');
  const old = await startCheck();
  await show('ola');
  expect(promo).toMatchObject({ code: '', checking: false, quote: null });
  const current = await startCheck();
  await act(async () => old.resolve(quote));
  expect(promo).toMatchObject({ checking: true, quote: null, applied: undefined });
  const price = { ...quote, discountGrosze: 900, totalGrosze: 7100 };
  await act(async () => current.resolve(price));
  expect(promo).toMatchObject({ checking: false, quote: price, problem: '' });
});

it('ignores repeated taps while pending and accepts a retry after clearing', async () => {
  await show('anna');
  const old = await startCheck();
  await act(async () => promo.apply());
  expect(promoQuote).toHaveBeenCalledTimes(1);
  await act(async () => promo.clear());
  expect(promo).toMatchObject({ checking: false, code: '', quote: null });
  const retry = await startCheck();
  expect(promoQuote).toHaveBeenCalledTimes(2);
  await act(async () => retry.resolve(quote));
  await act(async () => old.reject(new ApiError(409, 'Lost', 'HOLD_EXPIRED')));
  expect(onHoldLost).not.toHaveBeenCalled();
  expect(promo).toMatchObject({ checking: false, quote, problem: '' });
});

it('announces each distinct native selection once and resets on deselection', async () => {
  const announce = AccessibilityInfo.announceForAccessibility;
  await select('  ');
  expect(announce).not.toHaveBeenCalled();
  await select(' 10:00 ');
  await select('10:00');
  expect(announce).toHaveBeenCalledTimes(1);
  expect(announce).toHaveBeenNthCalledWith(1, '10:00');
  await select('11:00');
  await select('');
  expect(announce).toHaveBeenCalledTimes(2);
  expect(announce).toHaveBeenNthCalledWith(2, '11:00');
  await select('11:00');
  expect(announce).toHaveBeenCalledTimes(3);
  expect(announce).toHaveBeenNthCalledWith(3, '11:00');
});

it('leaves web announcements to the visible live region', async () => {
  Object.assign(Platform, { OS: 'web' });
  await select('10:00');
  await select('11:00');
  expect(AccessibilityInfo.announceForAccessibility).not.toHaveBeenCalled();
});
