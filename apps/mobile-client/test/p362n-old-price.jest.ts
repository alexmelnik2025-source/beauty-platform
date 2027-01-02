import { expect, it, jest } from '@jest/globals';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Text } from 'react-native';
import { OldPrice } from '../src/screens/market/OldPrice';

jest.mock('../src/ui', () => ({ colors: { muted: 'gray' } }));
jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  Text: jest.fn(({ children }: { children: string }) => children),
}));

function renderPrice(priceGrosze: number, compareAtPriceGrosze: number) {
  jest.mocked(Text).mockClear();
  return renderToStaticMarkup(
    createElement(OldPrice, {
      locale: 'pl',
      offer: {
        priceGrosze,
        compareAtPriceGrosze,
        lowestPrice30dGrosze: compareAtPriceGrosze,
        currency: 'ZZZ',
      },
    }),
  );
}

it.each([
  [0, 0],
  [1, 0],
  [100, 99],
  [100, 100],
])('renders no native text for current %i and previous %i minor units', (current, previous) => {
  expect(renderPrice(current, previous)).toBe('');
  expect(Text).not.toHaveBeenCalled();
});

it.each<[number, number, string]>([
  [0, 1, '0,01 ZZZ'],
  [100, 101, '1,01 ZZZ'],
])(
  'preserves an unknown currency for a one-unit discount from current %i',
  (current, previous, expected) => {
    expect(renderPrice(current, previous)).toBe(
      expected + 'Najniższa cena z 30 dni przed obniżką · ' + expected,
    );
  },
);

it('keeps the previous amount out of screen reader output and allows 200% native text', () => {
  expect(renderPrice(0, 123456789).replace(/\s/g, ' ')).toBe(
    '1 234 567,89 ZZZNajniższa cena z 30 dni przed obniżką · 1 234 567,89 ZZZ',
  );
  const reference = jest.mocked(Text).mock.lastCall![0];
  expect(reference['aria-hidden']).not.toBe(true);
  expect(reference.accessible).not.toBe(false);
  expect(reference.allowFontScaling).not.toBe(false);
  expect(reference.numberOfLines ?? 0).toBe(0);
  const props = jest.mocked(Text).mock.calls[0]![0];
  expect(props).toMatchObject({ accessible: false, 'aria-hidden': true });
  expect(props.accessibilityLabel).toBeUndefined();
  expect(props.allowFontScaling).not.toBe(false);
  expect(props.maxFontSizeMultiplier || Infinity).toBeGreaterThanOrEqual(2);
  expect(props.numberOfLines ?? 0).toBe(0);
  expect(props.adjustsFontSizeToFit).not.toBe(true);
});

it.each([undefined, null, 0, 100, 99, 123.5, Infinity, NaN])(
  'hides the entire comparison without a valid higher 30-day reference (%s)',
  (lowestPrice30dGrosze) => {
    jest.mocked(Text).mockClear();
    const offer = {
      priceGrosze: 100,
      currency: 'PLN',
      compareAtPriceGrosze: 200,
      lowestPrice30dGrosze: lowestPrice30dGrosze ?? undefined,
    };
    expect(renderToStaticMarkup(createElement(OldPrice, { locale: 'pl', offer }))).toBe('');
    expect(Text).not.toHaveBeenCalled();
  },
);
