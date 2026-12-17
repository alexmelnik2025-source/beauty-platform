import { expect, it, jest } from '@jest/globals';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { savedReducer } from '../src/screens/market/useSavedProducts';
import { PriceRange } from '../src/screens/market/PriceRange';
import { emptyMarketSelection } from '../src/shop';
import { marketWords } from '../src/screens/marketWords';

jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
  View: 'div',
  Text: 'span',
  StyleSheet: { create: (s: unknown) => s },
}));
jest.mock('../src/ui', () => ({ colors: {} }));

const initial = { ids: [], dirty: false, loaded: false };
it('replays early heart taps over stored products and preserves unrelated ids', () => {
  const tapped = savedReducer(savedReducer(initial, { toggle: 'old' }), { toggle: 'new' });
  const loaded = savedReducer(tapped, { load: ['old', 'keep', 'keep', null, 42, ' '] });
  expect(loaded).toEqual({ loaded: true, dirty: true, ids: ['keep', 'new'] });
  expect(savedReducer(loaded, { toggle: 'new' }).ids).toEqual(['keep']);
  expect(savedReducer(initial, { load: {} })).toEqual({ ...initial, loaded: true });
});

it('announces price bounds for both thumbs at the same price and skips a flat range', () => {
  const render = (max: number) =>
    renderToStaticMarkup(
      createElement(PriceRange, {
        range: { min: 100, max, currency: 'PLN' },
        locale: 'pl',
        selection: { ...emptyMarketSelection, min: 200, max: 200 },
        onChange: jest.fn(),
      }),
    );
  const inputs = render(300).match(/<input[^>]*>/g);
  expect(inputs).toHaveLength(2);
  expect(inputs?.[0]).toContain(
    'aria-label="' + marketWords.pl.price + ' ' + marketWords.pl.min + '"',
  );
  expect(inputs?.[0]).toContain('aria-valuemax="200"');
  expect(inputs?.[1]).toContain('aria-valuemin="200"');
  expect(inputs?.[1]).toContain('aria-valuetext=');
  expect(render(100)).toBe('');
});
