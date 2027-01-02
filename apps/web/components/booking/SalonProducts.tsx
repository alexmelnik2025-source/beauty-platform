'use client';

import { useEffect, useState } from 'react';
import { offerDiscount } from '../../../shared/offerPrice';
import { ProductAppChoice } from './ProductAppChoice';
import { hasStoreApp, type StoreLinks } from '@/lib/install-banner';
import { ProductDelivery } from './ProductDelivery';
import { api } from '@/lib/api';
import { withTax } from '@/lib/client-tax';
import { fill, LOCALE_TAGS, useI18n } from '@/lib/i18n';
import { formatPrice } from '@/lib/time';
import type { PublicSalonProducts } from '@/lib/types';

export function SalonProducts({
  taxed,
  slug,
  stores,
  onPickup,
}: {
  /** A salon in the USA that adds sales tax on products. */
  taxed?: boolean;
  slug: string;
  stores: StoreLinks;
  onPickup: (id: string) => void;
}) {
  const { t, locale } = useI18n();
  const tag = LOCALE_TAGS[locale];
  const [deliveryOpen, setDeliveryOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<PublicSalonProducts | null>(null);

  useEffect(() => {
    api<PublicSalonProducts>(`/v1/public/locations/${encodeURIComponent(slug)}/products`, {
      auth: false,
    })
      .then(setData)
      .catch(() => setData(null));
  }, [slug]);

  if (!data || data.products.length === 0) return null;
  const s = t.salonProducts;
  const price = (n: number) => withTax(formatPrice(n, data.currency, tag), taxed, locale);
  const shipping = data.fulfillment.includes('shipping');
  const appChoice = hasStoreApp(stores);
  const money = (amount: number) => formatPrice(amount, data.currency, tag);
  const comparison = (product: PublicSalonProducts['products'][number]) => {
    const discount = offerDiscount(product, locale, money);
    return (
      discount && (
        <span className="small muted" style={{ display: 'block' }}>
          <s aria-hidden="true">{discount.previous}</s> {discount.reference}
        </span>
      )
    );
  };

  return (
    <section className="salon-products" data-testid="salon-products">
      <button
        type="button"
        className="btn btn--quiet btn--small"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {fill(s.open, { n: String(data.products.length) })}
      </button>
      {open ? (
        <div className="stack" style={{ marginTop: 8 }}>
          {!shipping && !selected && <p className="small muted">{s.pickup}</p>}
          <ul className="list" aria-label={s.title}>
            {data.products.map((p) => (
              <li key={p.id} className="stack">
                <button
                  type="button"
                  className="list-row"
                  aria-expanded={selected === p.id}
                  onClick={() => {
                    setSelected(selected === p.id ? null : p.id);
                    setDeliveryOpen(false);
                  }}
                >
                  {p.photoId && (
                    <img
                      src={`/v1/public/photos/${p.photoId}`}
                      alt=""
                      width={48}
                      height={48}
                      style={{ objectFit: 'cover', borderRadius: 8 }}
                    />
                  )}
                  <span style={{ flex: 1, overflowWrap: 'anywhere' }}>
                    <strong>{p.name}</strong>
                    {comparison(p)}
                  </span>
                  <span>{price(p.priceGrosze)}</span>
                  <span aria-hidden="true">›</span>
                </button>
                {selected === p.id && (
                  <article className="stack" aria-label={p.name}>
                    {p.photoId && (
                      <img
                        src={`/v1/public/photos/${p.photoId}`}
                        alt={p.name}
                        width={160}
                        height={160}
                        style={{ objectFit: 'contain', maxWidth: '100%' }}
                      />
                    )}
                    <h3>{p.name}</h3>
                    {p.brand && <p>{p.brand}</p>}
                    {p.description && <p>{p.description}</p>}
                    <p>
                      {price(p.priceGrosze)} · {p.available ? s.available : s.unavailable}
                      {comparison(p)}
                    </p>
                    {!shipping && <p>{s.pickup}</p>}
                    {appChoice && <ProductAppChoice stores={stores} slug={slug} />}
                    <button
                      className={appChoice ? 'btn btn--quiet' : 'btn'}
                      type="button"
                      disabled={!p.available}
                      onClick={() => onPickup(p.id)}
                    >
                      {t.visitProducts.reserve}
                    </button>
                    {shipping && (
                      <button
                        className="btn btn--quiet"
                        type="button"
                        disabled={!p.available}
                        aria-expanded={deliveryOpen}
                        onClick={() => setDeliveryOpen(!deliveryOpen)}
                      >
                        {s.ship}
                      </button>
                    )}
                    {deliveryOpen && (
                      <ProductDelivery slug={slug} product={p} catalog={data} deliveryOnly />
                    )}
                  </article>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
