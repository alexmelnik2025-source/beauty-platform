import { expect, it } from 'vitest';
import {
  deliveryRequest,
  EMPTY_DELIVERY_TEXT,
  parseExpiry,
  parseMoney,
  parseRate,
} from '../../shared/deliveryDetails';
import { deliveryWords } from '../../shared/deliveryWords';

const pieces = [
  { productId: 'a', quantity: 10 },
  { productId: 'b', quantity: 2 },
];

it('sends only the pieces when nothing else is written', () => {
  expect(deliveryRequest(EMPTY_DELIVERY_TEXT, pieces, 'PLN')).toEqual({
    items: pieces,
    extra: {},
    errors: { rate: false, shipping: false, lines: {} },
    wrong: false,
  });
});

it('reads prices, batches, dates, the supplier, the rate and the transport', () => {
  const { items, extra, wrong } = deliveryRequest(
    {
      supplier: ' Dostawca A ',
      currency: 'EUR',
      rate: '4,27',
      shipping: '12',
      lines: { a: { price: '4,50', lot: ' L2701 ', expires: '11.2029' }, gone: { price: 'x' } },
    },
    pieces,
    'PLN',
  );
  expect(wrong).toBe(false);
  expect(items).toEqual([
    {
      productId: 'a',
      quantity: 10,
      unitPriceGrosze: 450,
      lotCode: 'L2701',
      expiresOn: '2029-11-30',
    },
    { productId: 'b', quantity: 2 },
  ]);
  expect(extra).toEqual({
    supplier: 'Dostawca A',
    currency: 'EUR',
    exchangeRate: 4.27,
    shippingGrosze: 1200,
  });
});

it('points at each wrong field', () => {
  const text = { ...EMPTY_DELIVERY_TEXT, currency: 'EUR', lines: { a: { price: '4,50' } } };
  expect(deliveryRequest(text, pieces, 'PLN')).toMatchObject({
    wrong: true,
    errors: { rate: true },
  });
  // The salon's own currency has no rate, and a rate without prices says nothing.
  expect(deliveryRequest(text, pieces, 'EUR').extra).toEqual({});
  expect(deliveryRequest({ ...text, lines: {} }, pieces, 'PLN')).toMatchObject({
    wrong: false,
    extra: {},
  });
  expect(deliveryRequest({ ...EMPTY_DELIVERY_TEXT, shipping: '12' }, pieces, 'PLN')).toMatchObject({
    wrong: true,
    errors: { shipping: 'needsPrice' },
  });
  expect(
    deliveryRequest(
      { ...EMPTY_DELIVERY_TEXT, lines: { a: { price: '4,5,0' }, b: { expires: '13.2029' } } },
      pieces,
      'PLN',
    ).errors.lines,
  ).toEqual({ a: { price: true, expires: false }, b: { price: false, expires: true } });
});

it('reads money, rates and dates as people write them', () => {
  expect(['', '4,5', '1 200', '0', '-1', '4,555'].map(parseMoney)).toEqual([
    null,
    450,
    120000,
    0,
    undefined,
    undefined,
  ]);
  expect(['', '4.27', '0', 'x'].map(parseRate)).toEqual([null, 4.27, undefined, undefined]);
  expect(
    ['', '2/2028', '2029-11', '2029-11-14', '2029-02-30', '14.11.2029'].map(parseExpiry),
  ).toEqual([null, '2028-02-29', '2029-11-30', '2029-11-14', undefined, undefined]);
});

it('has every word in every language', () => {
  const keys = Object.keys(deliveryWords.pl);
  for (const words of Object.values(deliveryWords)) {
    expect(Object.keys(words)).toEqual(keys);
    expect(Object.values(words).every((word) => word.trim())).toBe(true);
    expect(words.rate).toMatch(/\{from\}.*\{to\}/);
    expect(words.now).toContain('{amount}');
  }
});
