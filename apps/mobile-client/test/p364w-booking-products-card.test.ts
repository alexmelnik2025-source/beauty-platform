import { createElement, Fragment, useState, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import {
  changeSelection,
  type BookingProduct,
  type BookingSelection,
} from '../src/bookingProducts';
import { DICTIONARIES } from '../src/i18n';
import { BookingProductsCard } from '../src/screens/BookingProductsCard';
import { bookingProductsWords } from '../src/screens/bookingProductsWords';
import { visitProductsWords } from '../src/screens/visitProductsWords';
import { cartText } from '../src/shop';

const t = DICTIONARIES.en;
const labels = bookingProductsWords.en;
const picker = visitProductsWords.en;
const oil: BookingProduct = {
  id: 'oil',
  name: 'Oil',
  available: true,
  priceGrosze: 1250,
  brand: null,
  photoId: null,
  category: null,
  catalogProductId: null,
  description: null,
};

type Control = { accessibilityLabel: string; disabled?: boolean; onPress: () => void };
const controls = new Map<string, Control>();
let dimensions = { width: 390, fontScale: 1 };

vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>();
  return { ...react, useState: vi.fn(react.useState) };
});

vi.mock('../src/screens/market/ProductCard', () => ({ ProductPhoto: () => null }));
vi.mock('../src/ui', () => ({
  colors: {},
  Card: ({ children }: { children: ReactNode }) => children,
  Button: ({ label }: { label: string }) => label,
  Pressable: (props: Control) => {
    controls.set(props.accessibilityLabel, props);
    return null;
  },
}));

type Grid = {
  numColumns: number;
  data: BookingProduct[];
  ListHeaderComponent: ReactNode;
  ListEmptyComponent?: ReactNode;
  renderItem: (row: { item: BookingProduct }) => ReactNode;
};

vi.mock('react-native', () => {
  const container = ({ children }: { children: ReactNode }) => children;
  return {
    StyleSheet: { create: (styles: unknown) => styles },
    Platform: { OS: 'ios' },
    useWindowDimensions: () => dimensions,
    Modal: container,
    KeyboardAvoidingView: container,
    View: container,
    TextInput: () => null,
    Text: ({
      children,
      numberOfLines,
      allowFontScaling,
    }: {
      children: ReactNode;
      numberOfLines?: number;
      allowFontScaling?: boolean;
    }) =>
      createElement(
        'span',
        {
          'data-lines': numberOfLines,
          'data-fixed': allowFontScaling === false || undefined,
        },
        children,
      ),
    FlatList: (grid: Grid) =>
      createElement(
        'section',
        { 'data-columns': grid.numColumns },
        grid.ListHeaderComponent,
        grid.data.length
          ? grid.data.map((item) =>
              createElement(Fragment, { key: item.id }, grid.renderItem({ item })),
            )
          : grid.ListEmptyComponent,
      ),
  };
});

function control(label: string) {
  const button = controls.get(label);
  if (!button) throw new Error('Missing button ' + label);
  return button;
}

function card(previous: BookingProduct[], other: BookingProduct[]) {
  const items = { currency: 'PLN', previous, other };
  let choice: BookingSelection = { items, ids: [], personalIds: [], removed: [] };
  let open = false;
  function render(width = 390, fontScale = 1) {
    dimensions = { width, fontScale };
    controls.clear();
    // Preserve Selection's open state across static renders. Picker hooks use React.
    vi.mocked(useState).mockReturnValueOnce([
      open,
      (value) => {
        if (typeof value !== 'boolean') throw new Error('Expected picker visibility');
        open = value;
      },
    ]);
    return renderToStaticMarkup(
      createElement(BookingProductsCard, {
        items,
        failure: null,
        retry: vi.fn(),
        t,
        locale: 'en',
        selected: choice.ids,
        disabled: false,
        change: (product, direction) => {
          choice = changeSelection(choice, product, direction);
        },
      }),
    );
  }
  render();
  control(labels.buyMore).onPress();
  return render;
}

it('shows an empty picker without product sections and lets the client close it', () => {
  const render = card([], []);
  const html = render();
  expect(html).toContain(picker.noResults);
  expect(html).not.toContain(labels.previous);
  expect(html).not.toContain(labels.all);
  expect([...controls.keys()]).toEqual([labels.buyMore, picker.close]);
  control(picker.close).onPress();
  expect(render()).not.toContain(picker.noResults);
});

it.each([{ available: false }, { stockQuantity: 0 }])(
  'marks an unselected tile as sold out for %o',
  (stock) => {
    const render = card([], [{ ...oil, ...stock }]);
    const html = render();
    expect(html).toContain(t.shop.soldOut);
    expect(html).not.toContain(picker.noResults);
    expect(control(t.visitProducts.reserve + ': Oil').disabled).toBe(true);
    expect(controls.has(cartText.en.decrease + ': Oil')).toBe(false);
  },
);

it('limits two taps before the next render to the last available unit', () => {
  const render = card([], [{ ...oil, stockQuantity: 1 }]);
  render();
  const add = t.visitProducts.reserve + ': Oil';
  const button = control(add);
  expect(button.disabled).toBe(false);
  button.onPress();
  button.onPress();
  control(picker.close).onPress();
  const html = render();
  expect(html).toContain(labels.more);
  expect(html).toContain('>1</span>');
  expect(control(add).disabled).toBe(true);
  control(cartText.en.decrease + ': Oil').onPress();
  expect(render()).not.toContain(labels.more);
});

it.each([
  [390, 1, 2],
  [320, 1, 1],
  [390, 2, 1],
  [320, 2, 1],
])('keeps long names scalable and distinct at %i px and font scale %i', (width, scale, columns) => {
  const prefix = 'Extra nourishing treatment '.repeat(12);
  const previous = { ...oil, name: prefix + 'Light' };
  const other = { ...oil, id: 'rich', name: prefix + 'Rich' };
  const render = card([previous], [other]);
  const html = render(width, scale);
  expect(html).toContain('data-columns="' + columns + '"');
  for (const product of [previous, other]) {
    expect(html).toContain('<span>' + product.name + '</span>');
    expect(control(t.visitProducts.reserve + ': ' + product.name).disabled).toBe(false);
  }
});
