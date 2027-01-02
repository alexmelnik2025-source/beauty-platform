'use client';

import { checkoutCopy } from '@beauty/api-client/checkout';
import { CheckoutInfo } from '../shop/CheckoutInfo';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ProductDelivery } from './ProductDelivery';
import { api } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import { formatDay, formatPrice } from '@/lib/time';
import { clockText, salonTag } from '@/lib/us';
import type { PublicSalonProducts, UsedProducts } from '@/lib/types';
import { FieldError } from '../ui';

/**
 * Task Q3 (screen C): under "Jak było?" on the visit link page, once the visit took place —
 * what the specialist used ("Na wizycie użyto"), each with "Odłóż na następną wizytę". With a
 * next visit in this salon the product waits there at once. Without one (audit EJ fix, 28.11.2026)
 * the choice is kept on the server — it survives a reload — and "Umów kolejną wizytę" opens the
 * booking at the times of the same specialist; the chosen products are named in the form and put
 * aside for the new visit as soon as it is booked. Nothing is shown when nothing the salon sells to
 * clients was used. Paid at the salon, at pick-up. "Kup" orders the product for pick-up at the salon
 * on this completed visit (PR #149).
 */
export function UsedProductsByLink({
  endpoint,
  slug,
  timeZone,
}: {
  endpoint: string;
  slug: string;
  /** The salon's: times and dates read the American way in the USA. */
  timeZone: string;
}) {
  const { t, locale } = useI18n();
  const tag = salonTag(locale, timeZone);
  const s = t.visitProducts;
  const [data, setData] = useState<UsedProducts | null>(null);
  const [buying, setBuying] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<PublicSalonProducts | null>(null);
  useEffect(() => {
    let live = true;
    api<PublicSalonProducts>('/v1/public/locations/' + encodeURIComponent(slug) + '/products', {
      auth: false,
    })
      .then((result) => {
        if (live) setCatalog(result);
      })
      .catch(() => {
        if (live) setCatalog(null);
      });
    return () => {
      live = false;
    };
  }, [slug]);
  const [readError, setReadError] = useState('');
  const [busy, setBusy] = useState(false);
  /**
   * Task 760 (owner's rule: errors where the action is): a refused "Odłóż na następną wizytę" is
   * said under that product's button, not as a box above the list.
   */
  const [error, setError] = useState<{ id: string; text: string } | null>(null);

  const load = useCallback(
    () =>
      api<UsedProducts>(`${endpoint}/products/used`, { auth: false })
        .then((result) => {
          setData(result);
          setReadError('');
          return result;
        })
        .catch((err) => {
          setReadError(errorText(t, err));
          return null;
        }),
    [endpoint, t],
  );

  useEffect(() => {
    void load();
  }, [load]);

  if (!data)
    return readError ? (
      <section className="section stack" aria-label={s.usedTitle}>
        <h2 className="h3">{s.usedTitle}</h2>
        <p role="alert">{readError}</p>
        <button className="btn btn--quiet" type="button" onClick={() => void load()}>
          {t.common.retry}
        </button>
      </section>
    ) : null;
  if (data.products.length === 0) return null;
  const next = data.nextVisit;
  const money = (n: number) => formatPrice(n, data.currency, tag);
  const when = next
    ? `${clockText(next.time, tag)} · ${formatDay(next.date, tag, { short: true })}`
    : '';
  // Without a next visit, `reservedForNext` is what the client chose to put aside on it.
  const toBring = next ? [] : data.products.filter((p) => p.reservedForNext).map((p) => p.id);
  const query = new URLSearchParams({
    service: data.rebook.serviceId,
    staff: data.rebook.staffId,
    ...(toBring.length ? { product: toBring.join(',') } : {}),
  });

  async function run(
    productId: string,
    request: () => Promise<UsedProducts>,
    done?: (item: UsedProducts['products'][number] | undefined) => boolean,
  ) {
    setBusy(true);
    setError(null);
    try {
      setData(await request());
    } catch (e) {
      setError({ id: productId, text: errorText(t, e) });
      const refreshed = await load();
      // The request went through after all (e.g. a lost response): no error to show.
      if (done?.(refreshed?.products.find((p) => p.id === productId))) setError(null);
    } finally {
      setBusy(false);
    }
  }

  const save = (productId: string, action: 'next' | 'pickup' = 'next') =>
    run(
      productId,
      () =>
        api<UsedProducts>(`${endpoint}/products/${action}`, {
          method: 'POST',
          auth: false,
          body: { productId, quantity: 1 },
        }),
      (item) => Boolean(action === 'pickup' ? item?.pickupStatus : item?.reservedForNext),
    );

  const forget = (productId: string) =>
    run(productId, () =>
      api<UsedProducts>(`${endpoint}/products/next/${productId}`, {
        method: 'DELETE',
        auth: false,
      }),
    );

  const pickupButton = (product: UsedProducts['products'][number]) => (
    <>
      <CheckoutInfo items={[product]} />
      <button
        type="button"
        className="btn"
        disabled={busy}
        onClick={() => void save(product.id, 'pickup')}
      >
        {checkoutCopy[locale].order}
      </button>
    </>
  );

  return (
    <section
      className="section stack"
      aria-labelledby="used-products-title"
      data-testid="used-products"
    >
      <h2 id="used-products-title" className="h3">
        {s.usedTitle}
      </h2>
      <ul className="list" aria-label={s.usedTitle}>
        {data.products.map((p) => (
          <li key={p.id} className="stack" style={{ gap: 8 }}>
            <span className="row" style={{ alignItems: 'center', gap: 12 }}>
              {p.photoId ? (
                <img
                  src={`/v1/public/photos/${p.photoId}`}
                  alt=""
                  width={56}
                  height={56}
                  loading="lazy"
                  style={{ objectFit: 'cover', borderRadius: 10, flex: 'none' }}
                />
              ) : null}
              <span className="stack" style={{ gap: 2, flex: 1 }}>
                <span>
                  <strong>{p.name}</strong>
                  {p.brand ? <span className="muted"> · {p.brand}</span> : null}
                </span>
                <span className="small muted">
                  {money(p.priceGrosze)}
                  {!p.available && !p.reservedForNext && !p.pickupStatus
                    ? ` · ${s.unavailable}`
                    : ''}
                </span>
              </span>
            </span>
            {p.description && (
              <p className="small muted" style={{ overflowWrap: 'anywhere' }}>
                {p.description}
              </p>
            )}
            {p.pickupStatus ? (
              <p role="status">{p.pickupStatus === 'handed' ? s.pickupHanded : s.pickupOrdered}</p>
            ) : p.available ? (
              <>
                <button
                  type="button"
                  className="btn btn--quiet"
                  aria-expanded={buying === p.id}
                  aria-label={`${s.buy}: ${p.name}`}
                  onClick={() => setBuying(buying === p.id ? null : p.id)}
                >
                  {s.buy}
                </button>
                {buying === p.id &&
                  (catalog?.fulfillment.includes('shipping') ? (
                    <ProductDelivery slug={slug} catalog={catalog} product={p}>
                      {pickupButton(p)}
                    </ProductDelivery>
                  ) : (
                    pickupButton(p)
                  ))}
              </>
            ) : null}
            {next && p.reservedForNext ? (
              <p className="small" role="status">
                <strong>✓ {fill(s.savedForNext, { when })}</strong>
              </p>
            ) : p.reservedForNext ? (
              <p className="small row" role="status" style={{ alignItems: 'center', gap: 8 }}>
                <strong>✓ {s.chosenForNext}</strong>
                <button
                  type="button"
                  className="link-btn small"
                  disabled={busy}
                  aria-label={`${s.giveBack}: ${p.name}`}
                  onClick={() => void forget(p.id)}
                >
                  {s.giveBack}
                </button>
              </p>
            ) : (
              <button
                type="button"
                className="btn btn--quiet btn--block"
                disabled={busy || !p.available}
                aria-label={`${s.saveForNext}: ${p.name}`}
                aria-describedby={error?.id === p.id ? `used-product-${p.id}-error` : undefined}
                onClick={() => void save(p.id)}
              >
                {s.saveForNext}
              </button>
            )}
            <FieldError
              id={`used-product-${p.id}-error`}
              text={error?.id === p.id ? error.text : undefined}
            />
          </li>
        ))}
      </ul>
      <p className="small muted">{s.payAtPickup}</p>
      {next ? null : (
        <>
          <p className="small muted">
            {s.noNext}
            {toBring.length ? ` ${s.bookNextHint}` : ''}
          </p>
          <Link className="btn btn--block" href={`/${locale}/b/${slug}?${query.toString()}`}>
            {s.bookNext}
          </Link>
        </>
      )}
    </section>
  );
}
