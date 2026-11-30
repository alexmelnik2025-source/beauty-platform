'use client';

import { useSession } from '@/components/Session';
import { ShopIntegrationsSection } from '@/components/shop/ShopIntegrationsSection';

/** Task Q4: "Integracje" — the seller's products from its own Base or a product file. */
export default function ShopIntegrationsPage() {
  const { orgId, location, role } = useSession();
  // Owners and managers only; anyone else is sent to the calendar by the cabinet (lib/access.ts).
  if (role === 'staff') return null;
  return (
    <div className="page">
      <ShopIntegrationsSection base={`/v1/organizations/${orgId}/locations/${location.id}`} />
    </div>
  );
}
