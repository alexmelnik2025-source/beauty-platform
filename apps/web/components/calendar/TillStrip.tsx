'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { fill, useI18n } from '@/lib/i18n';
import { formatPrice } from '@/lib/time';
import type { SalonReport, TillClose as TillCloseView } from '@/lib/types';
import { DaySummary } from './DaySummary';
import { TillClose } from './TillClose';
import { useSalonTag } from '../Session';

/**
 * Task 228: "Kasa dnia" above the day's calendar — what the paid visits of the day brought, by
 * payment method (task 227), and how many came but are not paid yet. The numbers come from the
 * salon report of that one day, so the server decides who sees what: the whole salon for the
 * owner and managers, own visits for a specialist with "own earnings", nothing for others.
 * Task 229: the day's tips too, apart from the money for the visits.
 * Task 232: "Zamknij kasę" for the owner and managers (the whole salon).
 * QA 30.11 (B6): for the whole salon the money is the till's ("Powinno być w kasie" without what
 * was put in or taken out): products sold at the visits and gift vouchers sold that day count,
 * the part of a visit paid with a voucher does not — the same numbers as "Zamknij kasę".
 */
export function TillStrip({
  base,
  date,
  currency,
  refresh,
}: {
  base: string;
  date: string;
  currency: string;
  /** Changes whenever the calendar has new data, so a payment shows at once. */
  refresh: unknown;
}) {
  const [summaryOpen, setSummaryOpen] = useState(false);
  const { t } = useI18n();
  const tag = useSalonTag();
  const [report, setReport] = useState<SalonReport | null>(null);
  /** The whole salon: the day's till ("Zamknij kasę"), or null when it could not be read. */
  const [till, setTill] = useState<TillCloseView | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    api<SalonReport>(`${base}/reports`, { query: { from: date, to: date } })
      .then(async (r) => {
        // Owners and managers: the money comes from the till, as in "Zamknij kasę".
        const view =
          r.scope === 'location'
            ? await api<TillCloseView>(`${base}/reports/till-close`, { query: { date } }).catch(
                () => null,
              )
            : null;
        if (!alive) return;
        setReport(r);
        setTill(view);
      })
      .catch(() => {
        if (alive) setReport(null);
      });
    return () => {
      alive = false;
    };
  }, [base, date, refresh]);

  if (!report || report.from !== date) return null;
  const { totals } = report;
  const unpaid = totals.completed - totals.paid;
  const view = till && till.date === date ? till : null;
  const fromTill = view ? tillPayments(view, report) : null;
  const summary = (
    <>
      <button type="button" className="btn btn--quiet" onClick={() => setSummaryOpen(true)}>
        {t.daySummary.title}
      </button>
      {summaryOpen && (
        <DaySummary
          key={base + date}
          base={base}
          date={date}
          currency={currency}
          refresh={refresh}
          onClose={() => setSummaryOpen(false)}
        />
      )}
    </>
  );
  // Phone check 08.12 (W2): alone, the button keeps the strip's margins instead of touching the edge.
  if (
    totals.paid === 0 &&
    unpaid === 0 &&
    !fromTill?.length &&
    !view?.movements.length &&
    !view?.close
  )
    return <div className="till-strip">{summary}</div>;
  const money = (hundredths: number) => formatPrice(hundredths, currency, tag);
  // QA 30.11 (B6): one rule with "Zamknij kasę" — the visits' services and products and the gift
  // vouchers sold that day, without what was paid with vouchers. A specialist's own visits
  // (no till) keep what their paid visits brought.
  const payments = fromTill ?? report.payments;
  const total = fromTill
    ? fromTill.reduce((sum, p) => sum + p.revenueGrosze, view?.bonusesGrosze ?? 0)
    : totals.revenueGrosze;
  return (
    <div className="till-strip" role="status" aria-label={t.calendar.tillLabel} data-testid="till">
      <strong>
        {t.calendar.till}: {money(total)}
      </strong>
      {report.scope === 'own' ? <span className="muted">{t.calendar.tillOwn}</span> : null}
      {payments.map((p) => (
        <span key={p.method}>
          {p.method === 'unknown'
            ? t.reports.paymentsUnknown
            : t.appointment.paymentMethods[p.method]}{' '}
          {money(p.revenueGrosze)}
        </span>
      ))}
      {report.bonusPayment ? (
        <span>
          {t.loyalty.bonusTender}{' '}
          {money(report.bonusPayment.serviceGrosze + report.bonusPayment.productsGrosze)}
        </span>
      ) : null}
      {report.tips.totalGrosze > 0 ? (
        <span data-testid="till-tips">
          {t.calendar.tillTips} {money(report.tips.totalGrosze)}
        </span>
      ) : null}
      {unpaid > 0 ? (
        <span className="till-strip__unpaid">
          {fill(t.calendar.tillUnpaid, { n: String(unpaid) })}
        </span>
      ) : null}
      {summary}
      {view ? (
        <TillClose
          timeZone={report.location.timezone}
          base={base}
          view={view}
          currency={currency}
          onChange={setTill}
        />
      ) : null}
    </div>
  );
}

type TillPayment = { method: SalonReport['payments'][number]['method']; revenueGrosze: number };

/**
 * The day's money by way of paying, as the till counts it: cash = the cash visits (services and
 * products, without the part paid with vouchers) and vouchers sold for cash; card, BLIK… the same
 * way. Visits paid without saying how come from the report. Most money first, unknown last.
 */
function tillPayments(view: TillCloseView, report: SalonReport): TillPayment[] {
  const rows: TillPayment[] = [];
  const cash = view.visitsCashGrosze + view.vouchersCashGrosze;
  if (cash > 0 || report.payments.some((p) => p.method === 'cash')) {
    rows.push({ method: 'cash', revenueGrosze: cash });
  }
  for (const row of view.otherPayments) {
    rows.push({ method: row.method, revenueGrosze: row.totalGrosze });
  }
  rows.sort((a, b) => b.revenueGrosze - a.revenueGrosze);
  const unknown = report.payments.find((p) => p.method === 'unknown');
  if (unknown) rows.push({ method: 'unknown', revenueGrosze: unknown.revenueGrosze });
  return rows;
}
