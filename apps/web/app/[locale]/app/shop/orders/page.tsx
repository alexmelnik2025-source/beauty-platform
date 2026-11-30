'use client';

import { useSession } from '@/components/Session';
import { ShopOrdersSection } from '@/components/shop/ShopOrdersSection';

/** Fix 3 (28.11.2026): "Mój sklep" → "Zamówienia" — products put aside for visits, in one list. */
export default function ShopOrdersPage() {
  const { orgId, location } = useSession();
  return (
    <div className="page shop-page">
      <ShopOrdersSection base={`/v1/organizations/${orgId}/locations/${location.id}`} />
    </div>
  );
}
