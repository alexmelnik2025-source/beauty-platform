'use client';

import { Fragment, useEffect, useState } from 'react';
import type { components } from '@beauty/api-client';
import { api } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import { salesTaxWords } from '@/lib/sales-tax';
import { formatDay, formatPrice } from '@/lib/time';
import { ErrorBox, Sheet, Spinner } from '../ui';
import { useSalonTag } from '../Session';

export function DaySummary({
  base,
  date,
  currency,
  refresh,
  onClose,
}: {
  base: string;
  date: string;
  currency: string;
  refresh: unknown;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const tag = useSalonTag();
  const [report, setReport] = useState<components['schemas']['DaySummary'] | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    api<components['schemas']['DaySummary']>(base + '/reports/day-summary', { query: { date } })
      .then((data) => {
        if (active) setReport(data);
      })
      .catch((err) => {
        if (active) setError(errorText(t, err));
      });
    return () => {
      active = false;
    };
  }, [base, date, refresh, t, attempt]);
  const money = (value: number) => formatPrice(value, currency, tag);
  /** RP (08.12): "45,5%" in the reader's language; "brak" when no commission is set. */
  const percent = (value: number | null) =>
    value === null
      ? t.reports.commissionNone
      : `${new Intl.NumberFormat(tag, { maximumFractionDigits: 1 }).format(value)}%`;
  const salonProducts = report?.unassignedProductsGrosze ?? 0;
  return (
    <Sheet title={t.daySummary.title} onClose={onClose}>
      <p>{formatDay(date, tag)}</p>
      {error ? (
        <>
          <ErrorBox>{error}</ErrorBox>
          <button className="btn" onClick={() => setAttempt((n) => n + 1)}>
            {t.common.retry}
          </button>
        </>
      ) : !report ? (
        <Spinner />
      ) : (
        <>
          {!report.staff.length && <p>{t.daySummary.none}</p>}
          {report.staff.map((person) => (
            <section key={person.id}>
              <h3>{person.name}</h3>
              <dl className="kv">
                {person.services.map((service) => (
                  <Fragment key={service.id}>
                    <dt>
                      {service.name} × {service.quantity}
                    </dt>
                    <dd>{money(service.amountGrosze)}</dd>
                  </Fragment>
                ))}
                <dt>
                  {t.products.title} × {person.productsQuantity}
                </dt>
                <dd>{money(person.productsGrosze)}</dd>
                <dt>{t.calendar.tillTips}</dt>
                <dd>{money(person.tipsGrosze)}</dd>
                <dt>{t.daySummary.receipts}</dt>
                <dd>{money(person.totalGrosze)}</dd>
                <dt>
                  {fill(t.daySummary.commission, { percent: percent(person.commissionPercent) })}
                </dt>
                <dd data-testid="day-summary-commission">{money(person.commissionGrosze)}</dd>
                {person.productCommissionPercent > 0 ? (
                  // Owner 08.12.2026: the commission on the products sold at the visits.
                  <>
                    <dt>
                      {fill(t.daySummary.productCommission, {
                        percent: percent(person.productCommissionPercent),
                      })}
                    </dt>
                    <dd data-testid="day-summary-product-commission">
                      {money(person.productCommissionGrosze)}
                    </dd>
                  </>
                ) : null}
                <dt>
                  <strong>{t.daySummary.payout}</strong>
                </dt>
                <dd data-testid="day-summary-payout">
                  <strong>{money(person.payoutGrosze)}</strong>
                </dd>
              </dl>
            </section>
          ))}
          {salonProducts > 0 ? (
            // Products nobody is credited with, among them the shop orders handed over that day.
            <section data-testid="day-summary-salon-products">
              <h3>{t.services.filterNoOne}</h3>
              <dl className="kv">
                <dt>{t.products.title}</dt>
                <dd>{money(salonProducts)}</dd>
              </dl>
            </section>
          ) : null}
          <strong data-testid="day-summary-total">
            {report.scope === 'own' ? t.calendar.tillOwn : t.reports.turnover} ·{' '}
            {money(report.totalGrosze)}
          </strong>
          {report.salesTaxGrosze ? (
            <span className="small muted" data-testid="day-summary-tax">
              {salesTaxWords(locale).collected}: {money(report.salesTaxGrosze)}
            </span>
          ) : null}
          {report.ownerShareGrosze !== null && (report.staff.length > 0 || salonProducts > 0) ? (
            // RP (08.12): what stays in the salon after the commissions; tips are the specialists'.
            <p data-testid="day-summary-owner-share">
              <strong>
                {t.daySummary.ownerShare} · {money(report.ownerShareGrosze)}
              </strong>
              <br />
              <span className="small muted">{t.daySummary.ownerShareHint}</span>
            </p>
          ) : null}
          <dl className="kv">
            {report.payments.map((row) => (
              <Fragment key={row.method}>
                <dt>
                  {row.method === 'unknown'
                    ? t.reports.paymentsUnknown
                    : row.method === 'bonus'
                      ? t.loyalty.bonusTender
                      : row.method === 'voucher'
                        ? t.daySummary.voucher
                        : t.appointment.paymentMethods[row.method]}
                </dt>
                <dd>{money(row.amountGrosze)}</dd>
              </Fragment>
            ))}
          </dl>
        </>
      )}
    </Sheet>
  );
}
