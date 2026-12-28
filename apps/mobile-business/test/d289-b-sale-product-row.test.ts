import { createElement, useEffect, useState, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { SaleProductRow } from '../src/screens/SaleProductRow';
import { saleProductsWords } from '../src/screens/saleProductsWords';
import type { VisitSaleProduct } from '../src/stock';

vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useState: vi.fn(react.useState), useEffect: vi.fn(react.useEffect) };
});
const image = vi.hoisted(() =>
  vi.fn((_props: { source: { uri: string }; onError(): void }) => null),
);
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  Image: image,
}));
vi.mock('../src/screens/HistoryScreen', () => ({
  withNetworkTimeout: (request: Promise<unknown>) => request,
}));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

function picker() {
  const catalogCard = vi.fn().mockResolvedValue({ photoId: 'old' });
  const api = { catalogCard, absoluteUrl: (path: string) => path } as unknown as BusinessApi;
  const salon = {
    orgId: 'org',
    orgName: 'Org',
    locationId: 'loc',
    locationName: 'Salon',
    city: 'Warsaw',
    currency: 'PLN',
    role: 'owner' as const,
  };
  const name = 'Очень длинное название товара '.repeat(5).trim();
  function render(product: Partial<VisitSaleProduct> = {}) {
    image.mockClear();
    return renderToStaticMarkup(
      createElement(SaleProductRow, {
        api,
        salon,
        t: DICTIONARIES.ru,
        words: saleProductsWords.ru,
        product: {
          id: 'one',
          name,
          stockQuantity: 3,
          reserved: 1,
          catalogProductId: 'card',
          ...product,
        } as VisitSaleProduct,
        price: '125,00 zł',
        added: 1,
        busy: false,
        onSell: vi.fn(),
      }),
    );
  }
  // Run the photo effect on mount and replay its state on the next server render.
  async function mount() {
    const setPhoto = vi.fn();
    vi.mocked(useState).mockReturnValueOnce([null, setPhoto]);
    vi.mocked(useEffect).mockImplementationOnce((effect) => {
      effect();
    });
    render();
    await vi.waitFor(() => expect(setPhoto).toHaveBeenCalled());
    return (catalogProductId: string | null = 'card') => {
      vi.mocked(useState).mockReturnValueOnce([setPhoto.mock.calls.at(-1)![0], setPhoto]);
      render({ catalogProductId });
      return image.mock.calls[0]?.[0];
    };
  }
  return { catalogCard, mount, render, name };
}

it('shares a card request and refreshes a broken image on reopening', async () => {
  const { catalogCard, mount } = picker();
  const [first, second] = await Promise.all([mount(), mount()]);
  expect(catalogCard).toHaveBeenCalledTimes(1);
  expect(first()?.source.uri).toBe('/v1/public/photos/old');
  second()!.onError();
  catalogCard.mockResolvedValue({ photoId: 'new' });
  const reopened = await mount();
  expect(reopened()?.source.uri).toBe('/v1/public/photos/new');
  // A delayed error from the first row must leave the refreshed card cached.
  first()!.onError();
  expect((await mount())()?.source.uri).toBe('/v1/public/photos/new');
  expect(catalogCard).toHaveBeenCalledTimes(2);
});

it.each([null, 'replacement'])(
  'hides the old photo immediately when the card changes to %s',
  async (id) => {
    const { mount } = picker();
    const row = await mount();
    expect(row()).toBeDefined();
    expect(row(id)).toBeUndefined();
  },
);

it('retries a failed card request on reopening', async () => {
  const { catalogCard, mount } = picker();
  catalogCard.mockRejectedValueOnce(new Error('offline'));
  expect((await mount())()).toBeUndefined();
  expect((await mount())()?.source.uri).toBe('/v1/public/photos/old');
});

it('shows the full name, price and free stock and disables unavailable products', () => {
  const { render, name } = picker();
  const available = render();
  expect(available).toContain(name);
  expect(available).toContain('125,00 zł');
  expect(available).toContain('добавлено: 1');
  expect(available).toContain(DICTIONARIES.ru.products.stockLeft.replace('{n}', '2'));
  expect(available).not.toContain('aria-disabled="true"');
  for (const [stockQuantity, note] of [
    [0, 'нет в наличии'],
    [1, 'всё отложено для клиентов'],
  ] as const) {
    const row = render({ stockQuantity });
    expect(row).toContain(note);
    expect(row).toContain('aria-disabled="true"');
  }
});

it.each([null, { photoId: {} }])(
  'retries a malformed catalogue card on reopening (case %#)',
  async (card) => {
    const { catalogCard, mount } = picker();
    catalogCard.mockResolvedValueOnce(card);
    expect((await mount())()).toBeUndefined();
    expect((await mount())()?.source.uri).toBe('/v1/public/photos/old');
    expect(catalogCard).toHaveBeenCalledTimes(2);
  },
);
