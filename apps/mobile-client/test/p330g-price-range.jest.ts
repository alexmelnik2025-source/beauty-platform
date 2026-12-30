import { expect, it, jest } from '@jest/globals';
import { Children, isValidElement, createElement as h, type ReactNode } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { emptyMarketSelection } from '../src/shop';
import { PriceRange } from '../src/screens/market/PriceRange';
import {
  priceRange,
  priceSelection,
  catalogResults,
  type StockItem,
  type Filters,
} from '../src/screens/market/catalog';

type Slider = { onChange: (event: { target: { value: string } }) => void };
const mockSliders: Slider[] = [];
function mockView({ children }: { children: ReactNode }) {
  Children.forEach(children, (child) => {
    if (isValidElement<Slider>(child) && child.type === 'input') mockSliders.push(child.props);
  });
  return children;
}

jest.mock('../src/ui', () => ({ colors: {} }));
jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (s: unknown) => s },
  View: mockView,
  Text: ({ children, accessibilityRole }: { children: ReactNode; accessibilityRole?: string }) =>
    h('span', { role: accessibilityRole }, children),
}));

const range = { min: 100, max: 300, currency: 'PLN' };
const filters = { ...emptyMarketSelection, currency: 'PLN' };
function draw(selection: Partial<Filters>, onChange = jest.fn<(value: Filters) => void>()) {
  mockSliders.length = 0;
  return render(
    h(PriceRange, {
      range,
      selection: { ...filters, ...selection },
      locale: 'pl',
      onChange,
    }),
  );
}
function row(...prices: number[]) {
  return {
    id: 'item',
    name: 'Oil',
    offers: prices.map((priceGrosze, i) => ({
      priceGrosze,
      currency: 'PLN',
      available: i !== 0,
      salon: { slug: String(i), name: 'Salon ' + i },
    })),
  } as StockItem;
}
const results = (selection: Partial<Filters>) =>
  catalogResults([row(100, 125, 300)], { ...filters, ...selection }, null, '', 'pl');

it('keeps reversed limits consistent with dragging the lower thumb to the upper one', () => {
  const reversed = { ...filters, min: 250, max: 125 };
  expect(priceSelection(reversed, range)).toEqual({ ...reversed, min: 125 });
  expect(results(reversed)[0]?.fromPriceGrosze).toBe(125);
  const html = draw(reversed);
  expect(html).toContain('role="alert"');
  expect(html).toContain('aria-invalid="true"');
  expect(html.match(/value="125"/g)).toHaveLength(2);
});
it('leaves either end open and presents prices with a decimal comma without losing a grosz', () => {
  expect(draw({ max: 125 })).toContain('aria-valuetext="1,25');
  expect(draw({ min: 125 })).toContain('value="300"');
  expect(results({ max: 125 })[0]?.offers).toHaveLength(2);
  expect(results({ min: 125 })[0]?.offers).toHaveLength(2);
  expect(results({ min: 125, max: 125 })[0]?.fromPriceGrosze).toBe(125);
  expect(results({ max: 124, available: true })).toEqual([]);
  expect(results({ min: 125, salon: '0' })).toEqual([]);
  expect(results({})[0]?.offers).toHaveLength(3);
});
it('ignores malformed prices and drops stale bounds when the range disappears or currency changes', () => {
  const rows = [row(NaN, 100, 300)];
  expect(priceRange(rows)).toEqual(range);
  expect(catalogResults(rows, filters, null, '', 'pl')[0]?.offers).toHaveLength(2);
  expect(priceSelection({ ...filters, max: NaN }, range).max).toBeUndefined();
  for (const bounds of [priceRange([]), priceRange([row(100)]), { ...range, currency: 'EUR' }]) {
    expect(priceSelection({ ...filters, min: 125, available: true }, bounds)).toMatchObject({
      available: true,
      min: undefined,
      currency: undefined,
    });
  }
});

it('clears only the empty end and stops repeated moves at the opposite thumb', () => {
  const onChange = jest.fn<(value: Filters) => void>();
  const selection = { ...filters, min: 125, max: 200, available: true };
  draw(selection, onChange);
  mockSliders[1]!.onChange({ target: { value: '' } });
  expect(onChange).toHaveBeenLastCalledWith({ ...selection, max: undefined });
  mockSliders[0]!.onChange({ target: { value: '250' } });
  expect(onChange).toHaveBeenLastCalledWith({ ...selection, min: 200 });
  draw({ ...selection, min: 200 }, onChange);
  mockSliders[0]!.onChange({ target: { value: '250' } });
  expect(onChange).toHaveBeenCalledTimes(2);
});
