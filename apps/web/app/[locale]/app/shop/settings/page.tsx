'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import type { Location } from '@/lib/types';
import { SellerSettings } from '@/components/shop/SellerSettings';
import { ShippingSettings } from '@/components/shop/ShippingSettings';
import { ErrorBox } from '@/components/ui';
import { useSession } from '@/components/Session';
import { ReservationDays } from '@/components/shop/ReservationDays';
import { ShopIntegrationsSection } from '@/components/shop/ShopIntegrationsSection';
import { errorText, useI18n } from '@/lib/i18n';

/**
 * «Mój sklep» → «Ustawienia sklepu» (owner 28.11.2026): how many days a product put aside for a
 * visit waits, and — for owners and managers — the products from the salon's own Base or a file.
 */
export default function ShopSettingsPage() {
  const { t } = useI18n();
  const { orgId, location, role } = useSession();
  const closed = location.clientShop === false;
  const base = `/v1/organizations/${orgId}/locations/${location.id}`;
  const [settings, setSettings] = useState<Location | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    setError('');
    setSettings(null);
    api<Location>(base)
      .then((value) => {
        if (current) setSettings(value);
      })
      .catch((err) => {
        if (current) setError(errorText(t, err));
      });
    return () => {
      current = false;
    };
  }, [base, t]);
  return (
    <div className="page stack">
      <h1>{t.nav.shopSettings}</h1>
      {error && <ErrorBox>{error}</ErrorBox>}
      {closed && <p className="muted">{t.salonCountry.shopClosed}</p>}
      {role === 'owner' && !closed && <SellerSettings key={base} />}
      {settings?.id === location.id && !closed && (
        <>
          <ShippingSettings key={base} base={base} loc={settings} onSaved={setSettings} />
          <ReservationDays base={base} loc={settings} onSaved={setSettings} />
        </>
      )}
      {role !== 'staff' ? (
        <ShopIntegrationsSection key={'integrations:' + base} base={base} />
      ) : null}
    </div>
  );
}
