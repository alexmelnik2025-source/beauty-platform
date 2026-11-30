'use client';

import { useSession } from '@/components/Session';
import { ReservationDays } from '@/components/shop/ReservationDays';
import { ShopIntegrationsSection } from '@/components/shop/ShopIntegrationsSection';
import { useI18n } from '@/lib/i18n';

/**
 * «Mój sklep» → «Ustawienia sklepu» (owner 28.11.2026): how many days a product put aside for a
 * visit waits, and — for owners and managers — the products from the salon's own Base or a file.
 */
export default function ShopSettingsPage() {
  const { t } = useI18n();
  const { orgId, location, role } = useSession();
  const base = `/v1/organizations/${orgId}/locations/${location.id}`;
  return (
    <div className="page stack">
      <h1>{t.nav.shopSettings}</h1>
      <ReservationDays base={base} />
      {role !== 'staff' ? <ShopIntegrationsSection base={base} /> : null}
    </div>
  );
}
