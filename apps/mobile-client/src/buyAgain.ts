import { ApiError, type ClientApi, type ShippingOrder } from './api';
import { salonRow } from './screens/market/marketStock';
import type { StockItem } from './screens/market/catalog';
import { withNetworkTimeout } from './withNetworkTimeout';

/** The products of an earlier order as the salon sells them today. */
export type BoughtAgain = {
  rows: { row: StockItem; quantity: number; marketOfferId?: string }[];
  /** Names of what is no longer sold. */
  gone: string[];
  /** The order came by courier: the basket opens on the salon's delivery. */
  courier?: string;
};

type Ordered = Pick<ShippingOrder, 'items' | 'paymentMethod' | 'salonName'> & {
  salonSlug?: string;
  salonAddress?: string;
};

/** Only a salon's order that says which salon it was can be repeated. */
export function canBuyAgain(order: Ordered & Pick<ShippingOrder, 'status'>) {
  return order.status === 'delivered' && !!order.salonSlug && order.items.length > 0;
}

export async function buyAgain(
  api: Pick<ClientApi, 'salonProducts'>,
  order: Ordered,
  country?: string,
): Promise<BoughtAgain> {
  const slug = order.salonSlug ?? '';
  const delivery = order.paymentMethod === 'cod';
  let shop: Awaited<ReturnType<ClientApi['salonProducts']>> | undefined;
  try {
    shop = await withNetworkTimeout(api.salonProducts(slug, undefined, country));
  } catch (e) {
    // The salon closed its shop: nothing of it is sold.
    if (!(e instanceof ApiError && e.status === 404)) throw e;
  }
  const salon = {
    slug,
    name: order.salonName ?? '',
    city: '',
    addressLine: order.salonAddress ?? '',
  };
  const courier = delivery && !!shop?.fulfillment.includes('shipping');
  const rows = new Map<string, BoughtAgain['rows'][number]>();
  const gone = new Set<string>();
  for (const item of order.items) {
    const product = shop?.products.find((p) => p.id === item.productId && p.available);
    if (!shop || !product) {
      gone.add(item.name);
      continue;
    }
    const same = rows.get(product.id);
    if (same) same.quantity += item.quantity;
    else
      rows.set(product.id, {
        row: salonRow(salon, shop, product, country),
        quantity: item.quantity,
        // The shared basket of several salons is for collecting only.
        marketOfferId: courier ? undefined : product.marketOfferId,
      });
  }
  return {
    rows: [...rows.values()],
    gone: [...gone],
    ...(courier && rows.size ? { courier: slug } : {}),
  };
}
