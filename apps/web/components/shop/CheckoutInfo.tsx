'use client';

import { checkoutCopy, checkoutSellers } from '@beauty/api-client/checkout';
import { useI18n } from '@/lib/i18n';

export function CheckoutInfo({ items }: { items: Parameters<typeof checkoutSellers>[0] }) {
  const { locale } = useI18n();
  const w = checkoutCopy[locale];
  return (
    <div className="stack small" style={{ minWidth: 0, overflowWrap: 'anywhere', gap: 8 }}>
      {checkoutSellers(items).map(({ key, seller, products }) => (
        <div key={key}>
          {products && <p>{products}</p>}
          {seller ? (
            <>
              <strong>
                {w.seller} · {seller.legalName}
              </strong>
              <p>
                {w.number} {seller.registrationCountry} {seller.registrationNumber}
              </p>
              <p>{seller.legalAddress}</p>
            </>
          ) : (
            <p>{w.missing}</p>
          )}
        </div>
      ))}
      <details>
        <summary>{w.returns}</summary>
        <p>{w.rules}</p>
      </details>
      <details>
        <summary>{w.terms}</summary>
        <p>{w.conditions}</p>
      </details>
    </div>
  );
}
