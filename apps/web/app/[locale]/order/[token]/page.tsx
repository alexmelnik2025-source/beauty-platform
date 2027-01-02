'use client';
import { use, useEffect, useRef, useState } from 'react';
import type { components } from '@beauty/api-client';
import { directionsLink } from '@/components/booking/SalonProfile';
import styles from '@/components/booking/VisitProducts.module.css';
import { ErrorBox, LanguageSwitch, Spinner } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { errorText, useI18n, useSalonWords } from '@/lib/i18n';
import { encodeQr, qrSvg } from '@/lib/qr';
import { formatDay, formatPrice, toLocal } from '@/lib/time';
import { clockText, deviceTimeZone, salonTag } from '@/lib/us';

type Order = components['schemas']['ShippingOrder'];

const carriers = {
  inpost: ['InPost', 'https://inpost.pl/sledzenie-przesylek?number='],
  dpd: ['DPD', 'https://tracktrace.dpd.com.pl/parcelDetails?p1='],
  poczta_polska: ['Poczta Polska', 'https://emonitoring.poczta-polska.pl/?numer='],
} as const;

/** An order collected at the salon is never delivered: the client app's words. */
function status({ pickupAt, status }: Order) {
  if (pickupAt && status === 'new') return 'preparing';
  if (pickupAt && status === 'accepted') return 'ready';
  if (pickupAt && status === 'delivered') return 'collected';
  return status;
}

export default function OrderPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const { t } = useI18n();
  const [order, setOrder] = useState<Order | null>(null);
  useSalonWords(order?.pickupTimezone ?? undefined);
  const [failure, setFailure] = useState('');
  const [attempt, retry] = useState(0);
  // A quiet re-read on return to the page keeps the code on the screen: only a first read or the
  // retry button may show the spinner, and only an answer that the order is gone may replace it.
  const quiet = useRef(false);
  useEffect(() => {
    const refresh = () => {
      quiet.current = true;
      retry((n) => n + 1);
    };
    window.addEventListener('focus', refresh);
    let live = true;
    const background = quiet.current;
    quiet.current = false;
    if (!background) {
      setOrder(null);
      setFailure('');
    }
    api<Order>('/v1/public/shop/orders/' + encodeURIComponent(token), { auth: false })
      .then((result) => {
        if (!live) return;
        setOrder(result);
        setFailure('');
      })
      .catch((e) => {
        if (!live) return;
        const gone = e instanceof ApiError && [403, 404, 410].includes(e.status);
        if (background && !gone) return;
        setFailure(errorText(t, e));
      });
    return () => {
      window.removeEventListener('focus', refresh);
      live = false;
    };
  }, [token, t, attempt]);
  if (failure)
    return (
      <main className="narrow stack">
        <ErrorBox>{failure}</ErrorBox>
        <button className="btn" onClick={() => retry((n) => n + 1)}>
          {t.common.retry}
        </button>
      </main>
    );
  return order ? <OrderDetails order={order} /> : <Spinner />;
}

/** What the client app shows for the same order; changing it needs the app. */
function OrderDetails({ order }: { order: Order }) {
  const { t, locale } = useI18n();
  const d = t.delivery;
  const tag = salonTag(locale, order.pickupTimezone ?? deviceTimeZone());
  const money = (n: number) => formatPrice(n, order.currency, tag);
  const pickup = order.pickupAt ? toLocal(order.pickupAt, order.pickupTimezone ?? 'UTC') : null;
  const waiting = pickup && order.status !== 'delivered' && order.status !== 'cancelled';
  const carrier =
    order.carrier && Object.hasOwn(carriers, order.carrier)
      ? carriers[order.carrier as keyof typeof carriers]
      : null;
  return (
    <div className="booking">
      <header className="salon-head">
        <div className="salon-head-inner">
          <div className="top">
            <span className="small muted">{order.salonName}</span>
            <LanguageSwitch />
          </div>
          <h1 className="salon-name">{pickup ? d.pickup : d.orders}</h1>
          {order.salonAddress ? <span className="muted small">{order.salonAddress}</span> : null}
        </div>
      </header>
      <main className="narrow stack" style={{ overflowWrap: 'anywhere' }}>
        <div className="summary">
          {pickup ? (
            <span className="big">
              {clockText(pickup.time, tag)} · {formatDay(pickup.date, tag, { short: true })}
            </span>
          ) : null}
          <h2 style={{ font: '600 1rem var(--font-body)' }}>{d[status(order)]}</h2>
          {pickup ? (
            <span className="small">
              {d.margin} · {d.payment}
            </span>
          ) : null}
        </div>
        {waiting ? <PickupCode code={order.id.slice(0, 8).toUpperCase()} /> : null}
        {order.trackingNumber ? (
          <div className="stack">
            <span>
              {carrier?.[0] ?? d.other} · {order.trackingNumber}
            </span>
            {carrier ? (
              <a
                className="btn btn--quiet btn--block"
                href={carrier[1] + encodeURIComponent(order.trackingNumber)}
                rel="noreferrer"
              >
                {d.tracking}
              </a>
            ) : null}
          </div>
        ) : null}
        <section className="section">
          <ul className="list">
            {order.items.map((item, i) => (
              <li key={item.productId ?? i} className={styles.product}>
                {item.photoId ? (
                  <img
                    src={`/v1/public/photos/${item.photoId}`}
                    alt=""
                    width={48}
                    height={48}
                    style={{ objectFit: 'cover', borderRadius: 8 }}
                  />
                ) : null}
                <span className={styles.details}>
                  <strong>{item.name}</strong>
                  <span className="small muted">
                    {item.quantity} × {money(item.unitPriceGrosze)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
          {pickup ? null : (
            <span>
              {d.fee} · {money(order.shippingGrosze)}
            </span>
          )}
          <strong>
            {waiting ? d.due : d.sum} · {money(order.totalGrosze)}
          </strong>
        </section>
        {waiting && order.salonAddress ? (
          <a
            className="btn btn--quiet btn--block"
            href={directionsLink({
              name: order.salonName ?? '',
              addressLine: order.salonAddress,
              postalCode: '',
              city: '',
            })}
            target="_blank"
            rel="noopener noreferrer"
          >
            {t.booking.directions}
          </a>
        ) : null}
      </main>
    </div>
  );
}

function PickupCode({ code }: { code: string }) {
  const { t } = useI18n();
  const label = `${t.delivery.showCode} ${code}`;
  return (
    <figure className="qr-print" style={{ justifySelf: 'center' }}>
      <div
        className="qr-print__code"
        role="img"
        aria-label={label}
        dangerouslySetInnerHTML={{ __html: qrSvg(encodeQr(code), label) }}
      />
      <figcaption>
        <strong style={{ fontSize: '1.4rem', letterSpacing: '0.1em' }}>
          {code.slice(0, 4)} {code.slice(4)}
        </strong>
        <span>{t.delivery.showCode}</span>
      </figcaption>
    </figure>
  );
}
