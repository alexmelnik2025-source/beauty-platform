import { afterEach, expect, it, jest } from '@jest/globals';
import React, { createElement as h, type ComponentProps, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MarketFilters } from '../src/screens/MarketFilters';
import { marketWords } from '../src/screens/marketWords';
import type { Filters } from '../src/screens/market/catalog';
import { emptyMarketSelection, type MarketSelection } from '../src/shop';
import type { Chip } from '../src/ui';

type Button = ComponentProps<typeof Chip>;
type Search = { value: string; onChangeText: (text: string) => void; style: object };
const buttons: Button[] = [];
const views: object[] = [];
let search: Search | undefined;

jest.mock('../src/ui', () => ({
  colors: {},
  Chip: (props: Button) => {
    buttons.push(props);
    return null;
  },
}));
jest.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children, style }: { children: ReactNode; style: object }) => {
    views.push(style);
    return children;
  },
  Text: 'span',
  TextInput: (props: Search) => {
    search = props;
    return null;
  },
}));

afterEach(() => {
  jest.restoreAllMocks();
});

const words = marketWords.en;
const brands = Array.from({ length: 60 }, (_, i) => 'Brand ' + i);
const salons = new Map(brands.map((_, i) => ['id-' + i, 'Studio ' + i] as const));
const active: Filters = {
  brand: 'Brand 5',
  salon: 'id-2',
  salonName: 'Studio 2',
  price: 'high',
  available: true,
  min: 100,
  max: 500,
  currency: 'PLN',
};

function mount(selection: Filters = emptyMarketSelection) {
  // Retain both local values between static renders and feed changes back as a parent would.
  let open: keyof MarketSelection | null = null;
  let query = '';
  const onChange = jest.fn((next: Filters) => {
    selection = next;
  });
  const state = jest.spyOn(React, 'useState');
  function draw(empty = false) {
    buttons.length = views.length = 0;
    search = undefined;
    state.mockImplementationOnce(() => [
      open,
      (key) => {
        if (key !== null && key !== 'price' && key !== 'brand' && key !== 'salon')
          throw new Error('Invalid filter');
        open = key;
      },
    ]);
    state.mockImplementationOnce(() => [
      query,
      (text) => {
        if (typeof text !== 'string') throw new Error('Invalid search');
        query = text;
      },
    ]);
    renderToStaticMarkup(
      h(
        'div',
        { style: { width: 320 } },
        h(MarketFilters, {
          locale: 'en',
          all: 'All',
          brands: empty ? [] : brands,
          salons: empty ? new Map() : salons,
          selection,
          onChange,
        }),
      ),
    );
  }
  draw();
  return { draw, onChange };
}

function press(name: string) {
  const button = buttons.find((item) => item.a11yLabel === name);
  if (!button) throw new Error('Missing button: ' + name);
  button.onPress();
}

it('resets missing salon and brand independently, then restores default sorting', () => {
  const { draw, onChange } = mount(active);
  draw(true);
  press(words.salon + ', Studio 2');
  draw(true);
  press(words.salon + ', All');
  const withoutSalon = { ...active, salon: '', salonName: undefined };
  expect(onChange).toHaveBeenLastCalledWith(withoutSalon);
  draw(true);
  expect(buttons.map((b) => b.a11yLabel)).toEqual([
    words.sort + ', ' + words.high,
    words.brand + ', Brand 5',
  ]);
  press(words.brand + ', Brand 5');
  draw(true);
  press(words.brand + ', All');
  expect(onChange).toHaveBeenLastCalledWith({ ...withoutSalon, brand: '' });
  draw(true);
  press(words.sort + ', ' + words.high);
  draw(true);
  press(words.sort + ', ' + words.defaultOrder);
  expect(onChange).toHaveBeenLastCalledWith({ ...withoutSalon, ...emptyMarketSelection });
  draw(true);
  expect(buttons).toMatchObject([{ a11yLabel: words.sort, pressed: false, expanded: false }]);
});

it('hides an open list and its search when a category has no options', () => {
  const { draw, onChange } = mount();
  press(words.brand);
  draw();
  expect(search).toBeDefined();
  draw(true);
  expect(search).toBeUndefined();
  expect(buttons.map((b) => b.a11yLabel)).toEqual([words.sort]);
  expect(onChange).not.toHaveBeenCalled();
});

it('clears a fruitless search on switching lists and selects the last salon and brand', () => {
  const { draw, onChange } = mount();
  press(words.brand);
  draw();
  search!.onChangeText('missing');
  draw();
  expect(buttons.slice(3).map((b) => b.label)).toEqual(['All']);
  press(words.salon);
  draw();
  expect(search).toBeUndefined();
  expect(buttons.slice(3).map((b) => b.label)).toEqual(['All', ...salons.values()]);
  press(words.salon + ', Studio 59');
  draw();
  expect(buttons).toHaveLength(3);
  press(words.brand);
  draw();
  expect(search?.value).toBe('');
  expect(buttons.slice(3).map((b) => b.label)).toEqual(['All', ...brands]);
  search!.onChangeText(' BRAND 59 ');
  draw();
  expect(buttons.slice(3).map((b) => b.label)).toEqual(['All', 'Brand 59']);
  press(words.brand + ', Brand 59');
  expect(onChange).toHaveBeenLastCalledWith({
    price: '',
    salon: 'id-59',
    salonName: 'Studio 59',
    brand: 'Brand 59',
  });
  draw();
  expect(search).toBeUndefined();
  expect(buttons).toHaveLength(3);
});

it('allows rows to wrap and bounds long selections and search to a 320 px container', () => {
  const brand = 'Long brand '.repeat(8).trim();
  const { draw } = mount({ ...active, brand });
  press(words.brand + ', ' + brand);
  draw();
  const row = { flexDirection: 'row', flexWrap: 'wrap' };
  expect(views).toMatchObject([
    row,
    ...Array(3).fill({ maxWidth: '100%' }),
    { ...row, width: '100%' },
  ]);
  expect(search?.style).toMatchObject({ width: '100%' });
  expect(buttons[1]).toMatchObject({
    expanded: true,
    pressed: true,
    a11yLabel: words.brand + ', ' + brand,
  });
});
