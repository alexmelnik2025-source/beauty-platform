import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import type { ClientApi, ClientAppointment, Locale, ShopOffer } from '../../api';
import { formatMoment } from '../../format';
import { fill, type Dictionary } from '../../i18n';
import { nextVisitAt } from '../../shop';
import { colors } from '../../ui';
import { withNetworkTimeout } from '../../withNetworkTimeout';
import { ProductActionButton, useProductLock } from '../VisitProductsCard';

export function VisitPickup({
  api,
  t,
  locale,
  offer,
  name,
}: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  offer: ShopOffer;
  name: string;
}) {
  const [visits, setVisits] = useState<ClientAppointment[]>([]);
  const [reserved, setReserved] = useState(new Set<string>());
  const lock = useProductLock();
  const session = api.sessionId;
  useEffect(() => {
    let live = true;
    withNetworkTimeout(api.appointments('upcoming')).then(
      (result) => {
        const items = result?.items;
        if (live && session === api.sessionId && Array.isArray(items))
          setVisits(items.filter((v) => v?.id && v.salon?.slug && v.timezone));
      },
      () => {
        /* The other ways to receive this product remain available. */
      },
    );
    return () => {
      live = false;
    };
  }, [api, session]);

  const visit = nextVisitAt(visits, offer.salon.slug);
  if (!visit) return null;
  const when = formatMoment(visit.start, visit.timezone, locale);
  const label = fill(t.shop.reserve, { when });
  const key = visit.id + ':' + offer.productId;
  if (reserved.has(key))
    return (
      <Text role="status" style={{ color: colors.success }}>
        {fill(t.shop.reserved, { when })}
      </Text>
    );
  return (
    <ProductActionButton
      key={key}
      api={api}
      t={t}
      lock={lock}
      kind="secondary"
      label={label}
      a11yLabel={`${label}, ${name}, ${offer.salon.name}`}
      action={async () => {
        if (api.sessionId !== session) return;
        const result = await withNetworkTimeout(
          api.reserveProduct(visit.id, offer.productId, 1, { ifAbsent: true }),
        );
        if (
          !result?.reservations?.some(
            (r) => r.productId === offer.productId && r.status === 'reserved',
          )
        )
          throw new TypeError('Missing visit reservation');
        setReserved((previous) => new Set(previous).add(key));
      }}
    />
  );
}
