import type { MarketHome, ShopProduct } from '../../api';
import type { StockItem } from './catalog';

export type HomeItem = NonNullable<MarketHome['buyAgain']>[number];

/** A product of the home as the catalogue and the basket know it. The server sends only what is on sale. */
export function homeRow(item: HomeItem, country?: string): StockItem {
  return {
    id: item.productId,
    catalogProductId: item.catalogProductId,
    channel: 'market',
    country,
    name: item.name,
    brand: item.brand,
    category: 'other',
    ean: null,
    description: null,
    photoId: item.photoId,
    fromPriceGrosze: item.priceGrosze,
    offers: [
      {
        productId: item.productId,
        marketOfferId: item.marketOfferId,
        ...(item.variantLabel ? { variantLabel: item.variantLabel } : {}),
        priceGrosze: item.priceGrosze,
        currency: item.currency,
        available: true,
        fulfillment: ['pickup_at_salon'],
        salon: { ...item.salon, addressLine: '' },
      },
    ],
  };
}

/** The card of a product, under the same id as in the catalogue: its heart is one everywhere. */
export function homeCard(item: HomeItem): ShopProduct {
  return { ...homeRow(item), id: 'catalog-' + item.catalogProductId };
}
