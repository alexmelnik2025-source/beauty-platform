import { Children, isValidElement, useEffect, useState, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { BusinessApi, Product } from '../src/api';
import { pl } from '../src/locales/pl';
import { DeliveryCard } from '../src/screens/DeliveryCard';
import type { SalonChoice } from '../src/screens/SalonsScreen';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  memo: (fn: unknown) => fn,
  useCallback: (fn: unknown) => fn,
  useEffect: vi.fn(),
  useState: vi.fn(),
}));
vi.mock('../src/formDrafts', () => ({
  useFormDraft: (_key: string, initial: unknown) => useState(initial),
}));
vi.mock('../src/screens/ProductSalesSection', () => ({ invalidateSaleStock: vi.fn() }));

type Control = {
  children?: ReactNode;
  label?: string;
  product?: Product;
  stack?: boolean;
  accessibilityLabel?: string;
  editable?: boolean;
  disabled?: boolean;
  onChangeText?: (text: string) => void;
  value?: string;
  onPress?: () => void;
};
function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child) =>
    !isValidElement<Control>(child)
      ? []
      : child.props.product && typeof child.type === 'function'
        ? [child.props, ...controls((child.type as (props: Control) => ReactNode)(child.props))]
        : [child.props, ...controls(child.props.children)],
  );
}

function setup() {
  const state: unknown[] = [];
  const salon = { orgId: 'org', locationId: 'shop' } as SalonChoice;
  const delivery = vi.fn();
  const onSaved = vi.fn();
  const products = [oil];
  const onRefresh = vi.fn();
  const api = {
    delivery,
    products: vi.fn().mockResolvedValue({ products }),
    stockHistory: vi.fn().mockResolvedValue({ movements: [] }),
  };
  function render() {
    let i = 0;
    vi.mocked(useState).mockImplementation((initial?: unknown): [unknown, (v: unknown) => void] => {
      const slot = i++;
      if (slot === state.length) state.push(typeof initial === 'function' ? initial() : initial);
      return [
        state[slot],
        (v) => {
          state[slot] = typeof v === 'function' ? v(state[slot]) : v;
        },
      ];
    });
    vi.mocked(useEffect).mockImplementation((fn) => {
      fn();
    });
    return controls(
      DeliveryCard({
        api: api as unknown as BusinessApi,
        t: pl,
        salon,
        products,
        sold30: new Map(),
        onSaved,
        onRefresh,
      }),
    );
  }
  const input = () => render().find((c) => c.onChangeText)!;
  const save = () =>
    render().find((c) => c.label === pl.products.deliverySave.replace('{n}', '2'))!;
  input().onChangeText!('2');
  return { render, delivery, onSaved, onRefresh, api, input, save };
}

const oil = {
  id: 'oil',
  name: 'Olejek '.repeat(30),
  active: true,
  stockQuantity: 3,
  supplier: null,
} as Product;

const delivered = { ...oil, stockQuantity: 5 };
const receipt = { list: [delivered], products: 1, pieces: 2 };

it.each([
  { problem: 'missing quantity', list: [{ ...oil, stockQuantity: undefined }] },
  { problem: 'fractional quantity', list: [{ ...oil, stockQuantity: 1.5 }] },
  { problem: 'negative quantity', list: [{ ...oil, stockQuantity: -1 }] },
  { problem: 'duplicate product', list: [oil, delivered] },
])('keeps the original request after a receipt with a $problem', async ({ list }) => {
  const { render, delivery, onSaved, input, save } = setup();
  delivery.mockResolvedValueOnce({ ...receipt, list }).mockResolvedValueOnce(receipt);
  save().onPress!();
  render();
  await vi.waitFor(() => expect(input().editable).toBe(true));
  expect(onSaved).not.toHaveBeenCalled();
  expect(input().value).toBe('2');
  save().onPress!();
  render();
  await vi.waitFor(() => expect(onSaved).toHaveBeenCalledWith(receipt));
  expect(delivery.mock.calls[0]?.[3]).toEqual(expect.any(String));
  expect(delivery.mock.calls[1]).toEqual(delivery.mock.calls[0]);
});

it('keeps the catalog on an empty refresh and reconciles a lost reply without a second write', async () => {
  const { render, delivery, onSaved, onRefresh, api, input, save } = setup();
  delivery.mockRejectedValueOnce(new Error('offline'));
  api.products
    .mockResolvedValueOnce({ products: [] })
    .mockResolvedValueOnce({ products: [delivered] });
  api.stockHistory.mockResolvedValueOnce({ movements: [] }).mockResolvedValueOnce({
    movements: [{ kind: 'delivery', change: 2, quantityAfter: 5 }],
  });
  const press = save().onPress!;
  press();
  press();
  expect(input().editable).toBe(false);
  await vi.waitFor(() => expect(input().editable).toBe(true));
  expect(input().value).toBe('2');
  const refresh = () => render().find((c) => c.label === pl.day.refresh)!.onPress!();
  refresh();
  render();
  await vi.waitFor(() => expect(save().disabled).toBe(true));
  expect(onRefresh).not.toHaveBeenCalled();
  expect(onSaved).not.toHaveBeenCalled();
  refresh();
  render();
  await vi.waitFor(() => expect(onSaved).toHaveBeenCalledWith(receipt));
  expect(delivery).toHaveBeenCalledTimes(1);
});

it('stacks the quantity and retains the full accessible name at 320px and 200% text', () => {
  const { render, input } = setup();
  expect(render().find((c) => c.product)?.stack).toBe(true);
  expect(input().accessibilityLabel).toContain(oil.name);
});
