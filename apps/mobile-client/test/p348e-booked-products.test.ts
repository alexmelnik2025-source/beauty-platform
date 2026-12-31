import { setImmediate as settle } from 'node:timers/promises';
import { createElement, useEffect, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { ClientApi, type VisitProducts } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { BookedProducts } from '../src/screens/booking/BookedProducts';

vi.mock('react-native', async () => {
  const native = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...native,
    useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
    // Keep row styles inline so wrapping can be checked in the rendered markup.
    StyleSheet: { ...native.StyleSheet, create: (styles: unknown) => styles },
  };
});
vi.mock('../src/screens/market/ProductCard', () => ({ ProductPhoto: () => null }));
vi.mock('../src/screens/VisitProductsCard', () => ({ useVisitQuantity: () => ({}) }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: vi.fn(),
  useState: vi.fn(),
}));
afterEach(() => vi.resetAllMocks());

const empty: VisitProducts = {
  currency: 'USD',
  canChange: true,
  totalGrosze: 0,
  reservations: [],
  available: [],
};
function product(i: number): VisitProducts['reservations'][number] {
  return {
    id: `row-${i}`,
    productId: `p-${i}`,
    name: `Conditioner ${i} ${'for coloured hair '.repeat(6).trim()}`,
    quantity: 1,
    unitPriceGrosze: 100,
    totalGrosze: 100,
    status: 'reserved',
    photoId: null,
    createdAt: '2027-01-01T10:00:00Z',
  };
}

// Server rendering skips effects. Run the card's load once and replay its state on the next render.
function card(response: VisitProducts, chosen: string[] = []) {
  const client = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  const read = vi.spyOn(client, 'visitProducts').mockResolvedValue(response);
  const state: unknown[] = [];
  let index = 0;
  vi.mocked(useState).mockImplementation((initial?: unknown) => {
    const slot = index++;
    if (slot >= state.length) state.push(initial);
    return [
      state[slot],
      (value: unknown) => {
        state[slot] = typeof value === 'function' ? value(state[slot]) : value;
      },
    ];
  });
  const render = () => {
    index = 0;
    return renderToStaticMarkup(
      createElement(BookedProducts, {
        client,
        api: client,
        t: DICTIONARIES.en,
        locale: 'en',
        visitId: 'visit',
        chosen,
        result: { confirmed: chosen.length, unconfirmed: 0 },
        disabled: false,
        nameOf: () => 'Hair oil',
      }),
    );
  };
  render();
  const dispose = vi.mocked(useEffect).mock.calls[0]![0]();
  expect(read).toHaveBeenCalledWith('visit');
  return { render, dispose };
}

it('hides the empty card when there is nothing to add', async () => {
  const { render } = card(empty);
  await settle();
  expect(render()).toBe('');
});

it('wraps long names at 320px and counts only reserved units in a large order', async () => {
  const products = Array.from({ length: 40 }, (_, i) => product(i));
  const { render } = card({
    ...empty,
    totalGrosze: 4200,
    reservations: [
      ...products,
      { ...product(0), id: 'extra' },
      { ...product(41), status: 'handed' },
      { ...product(42), status: 'expired' },
    ],
  });
  await settle();
  const html = render();
  for (const [i, p] of products.entries())
    expect(html).toContain(`>${p.name} × ${i === 0 ? 2 : 1}<`);
  expect(html.match(/ × /g)).toHaveLength(40);
  expect(html).toContain('$41.00, pay at the salon');
  expect(html).toContain('aria-label="Change products"');
  expect(html).toContain('flex-wrap:wrap');
  expect(html).toContain('flex-shrink:1');
});

it('keeps the confirmation and offers a retry instead of showing a partial list', async () => {
  const { render } = card({ ...empty, reservations: [product(0), { ...product(1), name: ' ' }] }, [
    'p-0',
  ]);
  await settle();
  const html = render();
  expect(html).toContain('✓');
  expect(html).toContain(DICTIONARIES.en.retry);
  expect(html).not.toContain(product(0).name);
});

it('ignores a list that arrives after leaving the booking', async () => {
  const { render, dispose } = card({ ...empty, totalGrosze: 100, reservations: [product(0)] });
  dispose?.();
  await settle();
  expect(render()).toBe('');
});

it('announces missing quantities when the chosen product is absent from the returned list', async () => {
  const { render } = card(empty, ['oil', 'oil']);
  await settle();
  const html = render();
  expect(html).toContain('role="status"');
  expect(html).toContain('aria-live="polite"');
  expect(html).toContain('2 (Hair oil × 2)');
  expect(html).not.toContain('pay at the salon');
});
