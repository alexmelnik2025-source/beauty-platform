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
  value?: string;
  onChange?: (id: string, value: string) => void;
  onPress?: () => void;
};
function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Control>(child) ? [child.props, ...controls(child.props.children)] : [],
  );
}

function setup(product: Product) {
  const state: unknown[] = [];
  const salon = { orgId: 'org', locationId: 'shop' } as SalonChoice;
  const delivery = vi.fn();
  const onSaved = vi.fn();
  const products = [product];
  const api = {
    delivery,
    products: vi.fn().mockResolvedValue({ products }),
    stockHistory: vi.fn().mockResolvedValue({ movements: [] }),
  } as unknown as BusinessApi;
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
    return controls(DeliveryCard({ api, t: pl, salon, products, sold30: new Map(), onSaved }));
  }
  return { render, delivery, onSaved };
}

const oil = { id: 'oil', active: true, stockQuantity: 3, supplier: null } as Product;

it('keeps a product without a supplier field available in the full list', () => {
  const { render } = setup({ ...oil, supplier: undefined } as unknown as Product);
  expect(render().find((c) => c.product)?.product?.id).toBe('oil');
});

it.each([null, {}, { list: [], pieces: 2, products: 1 }, { list: [oil] }])(
  'keeps the original request for retry after incomplete confirmation %j',
  async (response) => {
    const { render, delivery, onSaved } = setup(oil);
    const success = { list: [{ ...oil, stockQuantity: 5 }], pieces: 2, products: 1 };
    delivery.mockResolvedValueOnce(response).mockResolvedValueOnce(success);
    render().find((c) => c.product)!.onChange!('oil', '2');
    const save = () =>
      render().find((c) => c.label === pl.products.deliverySave.replace('{n}', '2'))!.onPress!();
    save();
    render();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onSaved).not.toHaveBeenCalled();
    expect(render().find((c) => c.product)?.value).toBe('2');
    expect(render().some((c) => c.label === pl.day.refresh)).toBe(true);
    save();
    render();
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalledWith(success));
    expect(delivery.mock.calls[1]).toEqual(delivery.mock.calls[0]);
  },
);
