import { expect, it, jest } from '@jest/globals';
import { Children, isValidElement, useEffect, useState, type ReactNode } from 'react';
import { FlatList, Pressable, Text, TextInput, type FlatListProps } from 'react-native';
import { BusinessApi, type CatalogProduct } from '../src/api';
import { pl } from '../src/locales/pl';
import { ProductPickerSheet } from '../src/screens/ProductPickerSheet';
import type { VisitSaleProduct } from '../src/stock';
import { Button, ErrorText } from '../src/ui';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('react', () => ({
  ...jest.requireActual<typeof import('react')>('react'),
  useCallback: (callback: unknown) => callback,
  useMemo: (compute: () => unknown) => compute(),
  useState: jest.fn(),
  useEffect: jest.fn(),
}));

function elements<P>(node: ReactNode, type: React.JSXElementConstructor<P>) {
  return Children.toArray(node).flatMap(function visit(child): React.ReactElement<P>[] {
    if (!isValidElement<{ children?: ReactNode }>(child)) return [];
    if (child.type === type) return [child as React.ReactElement<P>];
    return Children.toArray(child.props.children).flatMap(visit);
  });
}

const products = [
  { id: 'wax', name: 'Wosk', catalogProductId: 'card-wax' },
  { id: 'oil', name: 'Olejek' },
  { id: 'soap', name: 'Mydło' },
].map(
  (item) => ({ priceGrosze: 2500, stockQuantity: null, reserved: 0, ...item }) as VisitSaleProduct,
);

function picker(failFirst = false) {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const card = { id: 'card-wax', brand: 'Barba', ean: '5901234567893' } as CatalogProduct;
  const request = jest.spyOn(api, 'catalogCard').mockResolvedValue(card);
  if (failFirst) request.mockRejectedValueOnce(new Error('offline'));
  const onAdd = jest.fn();
  const props = {
    api,
    t: pl,
    locale: 'pl' as const,
    products,
    usedIds: ['soap'],
    busy: false,
    error: '',
    money: String,
    onAdd,
    onClose: jest.fn(),
    salon: {
      orgId: 'org',
      locationId: 'salon',
      role: 'owner' as const,
      orgName: 'Org',
      locationName: 'Salon',
      city: 'Warszawa',
      currency: 'PLN',
    },
  };

  // Shallow-render the sheet in Node. Keep its state between interactions and run
  // its catalog effect when the dependencies change, including after a retry.
  const state: unknown[] = [];
  let cursor = 0;
  let previous: React.DependencyList | undefined;
  jest.mocked(useState).mockImplementation(<S>(initial?: S | (() => S)) => {
    const index = cursor++;
    if (index === state.length)
      state.push(typeof initial === 'function' ? (initial as () => S)() : initial);
    return [
      state[index] as S,
      (next: unknown) => {
        state[index] = typeof next === 'function' ? next(state[index]) : next;
      },
    ];
  });
  jest.mocked(useEffect).mockImplementation((effect, deps) => {
    if (
      deps &&
      previous &&
      deps.length === previous.length &&
      deps.every((v, i) => Object.is(v, previous?.[i]))
    )
      return;
    previous = deps;
    effect();
  });
  function render(overrides: Partial<Parameters<typeof ProductPickerSheet>[0]> = {}) {
    cursor = 0;
    const tree = ProductPickerSheet({ ...props, ...overrides });
    const list = elements<FlatListProps<VisitSaleProduct>>(tree, FlatList)[0]!.props;
    // The rows of a sale have their own component.
    const rows = (overrides.sale ? [] : Array.from(list.data ?? [])).map((item, index) => {
      const row = list.renderItem!({
        item,
        index,
        separators: { highlight() {}, unhighlight() {}, updateProps() {} },
      });
      // Shallow-render the memoized checkbox row as well as the sheet.
      const checkbox = row as React.ReactElement<
        object,
        React.MemoExoticComponent<(props: object) => ReactNode>
      >;
      return elements(checkbox.type.type(checkbox.props), Pressable)[0]!.props;
    });
    const add = elements(tree, Pressable)[0]!.props;
    return {
      names: rows.map((row) => row.accessibilityLabel),
      row: (name: string) => rows.find((row) => row.accessibilityLabel === name)!,
      search: elements(tree, TextInput)[0]!.props.onChangeText!,
      empty: elements(list.ListEmptyComponent as ReactNode, Text)[0]?.props.children,
      add,
      label: elements(add.children as ReactNode, Text)[0]?.props.children,
      data: list.data,
      submit: elements(tree, TextInput)[0]!.props.onSubmitEditing,
      error: elements(tree, ErrorText)[0]?.props.children,
      refresh: elements(tree, Button).find((button) => button.props.label === 'Odśwież')?.props,
    };
  }
  return { render, request, onAdd };
}

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

it('filters by name, catalog brand and EAN and explains an empty result', async () => {
  const { render } = picker();
  expect(render().names).toEqual(['Wosk', 'Olejek', 'Mydło']);
  await settle();
  for (const [query, name] of [
    ['LEJ', 'Olejek'],
    ['barba', 'Wosk'],
    ['67893', 'Wosk'],
  ] as const) {
    render().search(query);
    expect(render().names).toEqual([name]);
  }
  render().search('missing');
  expect(render().names).toEqual([]);
  expect(render().empty).toBe(pl.products.searchNone);
});

it('keeps saved products checked, toggles new ones and submits both salon product IDs', () => {
  const { render, onAdd } = picker();
  const saved = render().row('Mydło');
  expect(saved.accessibilityState?.checked).toBe(true);
  expect(saved.disabled).toBe(true);
  expect(render().add.disabled).toBe(true);

  function toggle(name: string) {
    const row = render().row(name);
    expect(row.disabled).toBe(false);
    row.onPress!({} as Parameters<NonNullable<typeof row.onPress>>[0]);
  }
  toggle('Wosk');
  expect(render().row('Wosk').accessibilityState?.checked).toBe(true);
  toggle('Wosk');
  expect(render().row('Wosk').accessibilityState?.checked).toBe(false);
  expect(render().add.disabled).toBe(true);
  toggle('Wosk');
  toggle('Olejek');
  const { add, label } = render();
  expect(label).toBe('Gotowe · 2');
  expect(add.disabled).toBe(false);
  add.onPress!({} as Parameters<NonNullable<typeof add.onPress>>[0]);
  expect(onAdd.mock.calls).toEqual([[['wax', 'oil']]]);
});

it('retries the failed catalog request and makes the recovered card searchable', async () => {
  const { render, request } = picker(true);
  render();
  await settle();
  const failed = render();
  expect(failed.error).toBe(pl.error.network);
  expect(request.mock.calls).toEqual([['org', 'salon', 'card-wax']]);
  failed.refresh!.onPress();
  render();
  await settle();
  const recovered = render();
  expect(request.mock.calls).toEqual(Array(2).fill(['org', 'salon', 'card-wax']));
  expect(recovered.error).toBeUndefined();
  expect(recovered.refresh).toBeUndefined();
  recovered.search('Barba');
  expect(render().names).toEqual(['Wosk']);
});

it('sells by an exact barcode on Enter, never a piece that is put aside for a client', () => {
  const { render, request } = picker();
  const onSell = jest.fn<(id: string, onSold?: () => void) => void>();
  const sale = { added: (id: string) => (id === 'oil' ? 2 : 0), onSell };
  const list = [
    { ...products[0]!, barcode: '5901234567893', stockQuantity: 5, reserved: 0 },
    { ...products[1]!, barcode: 'OIL-1', stockQuantity: 2, reserved: 2 },
  ];
  const view = () => render({ sale, products: list, usedIds: undefined, onAdd: undefined });
  const enter = () => (view().submit as () => void)();
  view();
  // The pictures are read by the rows on the screen, not for the whole list at once.
  expect(request).not.toHaveBeenCalled();

  view().search('5901');
  expect(view().data).toEqual([list[0]]);
  enter();
  expect(onSell).not.toHaveBeenCalled();
  view().search('5901234 567893');
  enter();
  expect(onSell.mock.calls.map(([id]) => id)).toEqual(['wax']);
  onSell.mock.calls[0]![1]!();
  expect(view().data).toHaveLength(2);

  view().search('oil-1');
  enter();
  expect(onSell).toHaveBeenCalledTimes(1);
  expect(view().error).toBe(pl.products.outOfStock);
  view().search('oil');
  expect(view().error).toBeUndefined();
});

it('finds used products by grouped salon barcodes and catalog EANs', async () => {
  const { render } = picker();
  const items = products.map((item) => (item.id === 'oil' ? { ...item, barcode: 'OIL-1' } : item));
  const view = () => render({ products: items });
  view();
  await settle();
  view().search('oil - 1');
  expect(view().names).toEqual(['Olejek']);
  view().search('590 1234 567893');
  expect(view().names).toEqual(['Wosk']);
  view().search('590-1234-567893');
  expect(view().names).toEqual(['Wosk']);
});

it('clears the barcode warning when reserved stock becomes available', () => {
  const { render } = picker();
  const sale = { added: () => 0, onSell: jest.fn() };
  const view = (reserved: number) =>
    render({
      sale,
      products: [{ ...products[1]!, barcode: 'OIL-1', stockQuantity: 1, reserved }],
    });
  view(1).search('OIL-1');
  (view(1).submit as () => void)();
  expect(view(1).error).toBe(pl.products.outOfStock);
  expect(view(0).error).toBeUndefined();
  expect(sale.onSell).not.toHaveBeenCalled();
});
