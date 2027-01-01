import { ApiError, type ClientApi, type ShopOffer, type ShopProduct } from '../../api';
import { salonShopProduct } from '../../shop';
import { offerRows, type StockItem } from './catalog';

type SalonShop = Awaited<ReturnType<ClientApi['salonProducts']>>;

/** One row of a salon's own list. It never carries a Market reference to checkout. */
export function salonRow(
  salon: ShopOffer['salon'],
  shop: SalonShop,
  item: SalonShop['products'][number],
  country: string | undefined,
): StockItem {
  return {
    ...salonShopProduct(salon, shop, { ...item, marketOfferId: undefined }),
    channel: 'salon',
    country,
    category: item.category ?? 'other',
    ean: null,
    fromPriceGrosze: item.priceGrosze,
  };
}

export async function marketCard(
  api: ClientApi,
  id: string,
  signal: AbortSignal,
  country?: string,
) {
  const card = await api.shopProduct(id, { country, signal });
  if (card?.id !== id || !Array.isArray(card.offers) || !card.offers.length)
    throw new ApiError(404, 'Product unavailable');
  return card;
}

// Hearts are local card ids, never an authority for stock. Resolve them independently of
// the current list page, and keep unavailable ids for when the buyer returns to that country.
export async function savedStock(
  api: ClientApi,
  ids: string[],
  signal: AbortSignal,
  country?: string,
) {
  const cards: ShopProduct[] = [];
  const keys = ids
    .filter((id) => id.startsWith('catalog-'))
    .map((id) => id.slice('catalog-'.length));
  for (let i = 0; i < keys.length && !signal.aborted; i += 4) {
    const batch = await Promise.all(
      keys.slice(i, i + 4).map(async (id) => {
        try {
          return await marketCard(api, id, signal, country);
        } catch (error) {
          if (error instanceof ApiError && error.status === 404) return null;
          throw error;
        }
      }),
    );
    for (const card of batch) if (card) cards.push(card);
  }
  return cards.flatMap((card) => offerRows(card, country));
}
