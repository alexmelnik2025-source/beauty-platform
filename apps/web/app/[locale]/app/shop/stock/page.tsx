'use client';

import { ProductsSection } from '@/components/products/ProductsSection';
import { useSession } from '@/components/Session';

/**
 * «Mój sklep» → «Magazyn» (owner 28.11.2026: products only in the shop, not in "Usługi"): prices,
 * pieces in stock, purchase prices, suppliers, deliveries, stocktaking, write-offs and the stock
 * CSV. A specialist still picks a product at a visit from the same list.
 */
export default function ShopStockPage() {
  const { orgId, location } = useSession();
  return <ProductsSection base={`/v1/organizations/${orgId}/locations/${location.id}`} />;
}
