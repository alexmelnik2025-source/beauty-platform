'use client';
import { use, useEffect, useState } from 'react';
import type { components } from '@beauty/api-client';
import { api } from '@/lib/api';
import { errorText, LOCALE_TAGS, useI18n } from '@/lib/i18n';
import { formatPrice } from '@/lib/time';

const carriers = {
  inpost: ['InPost', 'https://inpost.pl/sledzenie-przesylek?number='],
  dpd: ['DPD', 'https://tracktrace.dpd.com.pl/parcelDetails?p1='],
  poczta_polska: ['Poczta Polska', 'https://emonitoring.poczta-polska.pl/?numer='],
} as const;

/** An order collected at the salon is never delivered: the client app's words. */
function status({ pickupAt, status }: components['schemas']['ShippingOrder']) {
  if (pickupAt && status === 'accepted') return 'ready';
  if (pickupAt && status === 'delivered') return 'collected';
  return status;
}

export default function OrderPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const { t, locale } = useI18n();
  const [order, setOrder] = useState<components['schemas']['ShippingOrder'] | null>(null);
  const [failure, setFailure] = useState('');
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let live = true;
    setOrder(null);
    setFailure('');
    api<components['schemas']['ShippingOrder']>(
      '/v1/public/shop/orders/' + encodeURIComponent(token),
      { auth: false },
    )
      .then((result) => {
        if (live) setOrder(result);
      })
      .catch((e) => {
        if (live) setFailure(errorText(t, e));
      });
    return () => {
      live = false;
    };
  }, [token, t, attempt]);
  const carrier =
    order?.carrier && Object.hasOwn(carriers, order.carrier)
      ? carriers[order.carrier as keyof typeof carriers]
      : null;
  return (
    <main className="container section stack">
      <h1>{order?.pickupAt ? t.delivery.pickup : t.delivery.orders}</h1>
      {failure ? (
        <>
          <p role="alert">{failure}</p>
          <button className="btn" onClick={() => retry((n) => n + 1)}>
            {t.common.retry}
          </button>
        </>
      ) : order ? (
        <>
          <h2>{t.delivery[status(order)]}</h2>
          <ul>
            {order.items.map((item, i) => (
              <li key={item.productId ?? i}>
                {item.name} × {item.quantity}
              </li>
            ))}
          </ul>
          <p>{formatPrice(order.totalGrosze, order.currency, LOCALE_TAGS[locale])}</p>
          {order.trackingNumber && (
            <p>
              {carrier?.[0] ?? t.delivery.other} · {order.trackingNumber}{' '}
              {carrier && (
                <a href={carrier[1] + encodeURIComponent(order.trackingNumber)} rel="noreferrer">
                  {t.delivery.tracking}
                </a>
              )}
            </p>
          )}
        </>
      ) : (
        <p>{t.common.loading}</p>
      )}
    </main>
  );
}
