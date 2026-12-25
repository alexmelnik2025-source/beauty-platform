import { expect, it, vi } from 'vitest';
import { ClientApi, type ShopProduct } from '../src/api';
import { marketCardLink } from '../src/deepLink';
import { sellerOrder } from '../src/shop';
import { groupProducts, offerRows } from '../src/screens/market/catalog';
import { marketCard, salonStock, savedStock } from '../src/screens/market/marketStock';

vi.mock('../src/config', () => ({ WEB_URL: 'https://app.example.com' }));

const cardId = 'c056fdc5-7d3e-4541-9172-0391f2135825';
const foreign = '7594f9bd-2b89-4850-a9e1-62847aff9335';
const signal = new AbortController().signal;
const store = { get: async () => null, set: async () => {} };
const card: ShopProduct = {
  id: cardId,
  name: 'Mask',
  brand: null,
  ean: null,
  photoId: null,
  description: null,
  category: 'hair_care',
  fromPriceGrosze: 2500,
  offers: ['one', 'two', 'one'].map((slug, i) => ({
    salon: { name: slug, slug, city: 'Warszawa', addressLine: '' },
    productId: 'local-' + i,
    marketOfferId: 'offer-' + i,
    currency: 'PLN',
    available: true,
    fulfillment: ['pickup_at_salon'],
    priceGrosze: 2500 + i * 100,
    variantLabel: i === 2 ? '200 ml' : '100 ml',
  })),
};

it('keeps one catalog id for two sellers and sends the selected Market reference to checkout', () => {
  const rows = offerRows(card, 'PL');
  expect(groupProducts(rows)).toMatchObject([{ id: 'catalog-' + card.id, offers: card.offers }]);
  expect(sellerOrder([rows[1]!], new Map([['local-1', 1]])).checkoutItems).toEqual([
    { productId: 'offer-1', quantity: 1 },
  ]);
});

it('uses the buyer session and country for both channels, search, saved cards and direct links', async () => {
  const calls: string[] = [];
  const api = new ClientApi('', store, async (url, init) => {
    if (url.endsWith('/verify'))
      return Response.json({ person: { locale: 'pl' }, token: 'session' });
    expect(init?.signal).toBe(signal);
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer session');
    calls.push(url);
    if (url.includes(foreign)) return Response.json({}, { status: 404 });
    if (url.includes('/locations/'))
      return Response.json({
        currency: 'PLN',
        fulfillment: ['pickup_at_salon'],
        products: [
          {
            id: 'private',
            name: 'Salon',
            available: true,
            priceGrosze: 1900,
            inMarketplace: false,
          },
          {
            id: 'local-1',
            name: 'Mask',
            available: true,
            priceGrosze: 2600,
            marketOfferId: 'offer-1',
          },
        ],
      });
    if (url.includes('page=')) return Response.json({ products: [card] });
    return Response.json(card);
  });
  await api.verifyCode('test@example.com', '123456', 'pl');
  const salon = { slug: 'two', name: 'Two' };
  const rows = await salonStock(api, [salon, salon], false, signal, 'PL', vi.fn());
  expect(rows.map((row) => row.id)).toEqual(['private', 'local-1']);
  expect(rows[1]!.offers[0]!.marketOfferId).toBeUndefined();
  await api.shop({ q: ' 1234 5678 ', page: 2, category: 'hair_care' }, { signal, country: 'PL' });
  const saved = await savedStock(
    api,
    ['private', 'catalog-' + foreign, 'catalog-' + cardId],
    signal,
    'PL',
  );
  expect(saved.map((row) => row.id)).toEqual(['local-0', 'local-1', 'local-2']);
  const id = marketCardLink('beauty-client://market/products/' + foreign + '?country=LV');
  expect(id).toBe(foreign);
  await expect(marketCard(api, id!, signal, 'PL')).rejects.toMatchObject({ status: 404 });
  expect(calls).toEqual([
    '/v1/public/locations/two/products?country=PL',
    '/v1/public/shop/products?page=2&pageSize=24&q=1234+5678&category=hair_care&country=PL',
    '/v1/public/shop/products/' + foreign + '?country=PL',
    '/v1/public/shop/products/' + cardId + '?country=PL',
    '/v1/public/shop/products/' + foreign + '?country=PL',
  ]);
  expect(marketCardLink('https://other.example.com/market/products/' + card.id)).toBeUndefined();
  expect(marketCardLink('beauty-client://market/products/../' + card.id)).toBeUndefined();
});
