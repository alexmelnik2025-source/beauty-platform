'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useSession, useSalonTag, useClock } from '@/components/Session';
import { can } from '@/lib/access';
import { ErrorBox, FieldError, Spinner } from '@/components/ui';
import { api, apiResponse } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import { salesTaxWords } from '@/lib/sales-tax';
import { addDays, formatDay, formatPrice, todayIn } from '@/lib/time';
import type { SalonReport } from '@/lib/types';
import { Commissions, useCommissionEditor } from './Commissions';
import { isTwelveHour, weekDays } from '@/lib/us';

type Period = 'today' | 'thisMonth' | 'lastMonth' | 'last30' | 'thisYear' | 'custom';
/** RP (08.12): the presets in the order of the tabs. */
const PERIODS = ['today', 'thisMonth', 'lastMonth', 'last30', 'thisYear', 'custom'] as const;
/** The CSV files of "Raporty" (tasks 30, 238, 392, 422, 455). */
type CsvFile = 'visits' | 'till' | 'payout' | 'products' | 'stock-history';

/** The first and last day of a period, in the salon's own dates. */
function rangeOf(period: Period, today: string): { from: string; to: string } {
  const monthStart = `${today.slice(0, 8)}01`;
  if (period === 'lastMonth') {
    const lastEnd = addDays(monthStart, -1);
    return { from: `${lastEnd.slice(0, 8)}01`, to: lastEnd };
  }
  if (period === 'last30') return { from: addDays(today, -29), to: today };
  if (period === 'today') return { from: today, to: today };
  if (period === 'thisYear') return { from: `${today.slice(0, 4)}-01-01`, to: today };
  return { from: monthStart, to: today };
}

const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000;

/** RP (08.12): a period longer than two months is drawn month by month, a shorter one by day. */
const granularityOf = (from: string, to: string): 'day' | 'month' =>
  daysBetween(from, to) > 62 ? 'month' : 'day';

/** Task 31: "+12%" / "−5%" against the days before; nothing when there is nothing to compare. */
function change(now: number, before: number): { text: string; up: boolean } | null {
  if (before <= 0 || now === before) return null;
  const percent = Math.round(((now - before) / before) * 100);
  if (percent === 0) return null;
  return { text: `${percent > 0 ? '+' : '−'}${Math.abs(percent)}%`, up: percent > 0 };
}

/** Monday … Sunday in the reader's language (2026-11-02 was a Monday). */
function weekdayName(weekday: number, localeTag: string): string {
  return new Intl.DateTimeFormat(localeTag, { timeZone: 'UTC', weekday: 'long' }).format(
    new Date(Date.UTC(2026, 10, 1 + weekday)),
  );
}

/**
 * Task 14: the owner's report — visits, revenue, clients, specialists, services, day by day.
 * A specialist with "prices and own results" sees only their own visits (the server decides).
 */
/** Task 260: the label of each "how far ahead" bucket. */
const LEAD_LABELS = {
  sameDay: 'leadSameDay',
  nextDay: 'leadNextDay',
  week: 'leadWeek',
  twoWeeks: 'leadTwoWeeks',
  later: 'leadLater',
} as const;

/** Task 304: the label of each kind of discount. */
const DISCOUNT_LABELS = {
  coupon: 'discountCoupon',
  tier: 'discountTier',
  happyHours: 'discountHappyHours',
} as const;

/** Task 294: the label of each "how long before the visit" bucket of cancellations. */
const NOTICE_LABELS = {
  twoHours: 'noticeTwoHours',
  day: 'noticeDay',
  threeDays: 'noticeThreeDays',
  later: 'noticeLater',
} as const;

/** Task Q2: the label of a booking channel; a utm_source of the salon's own link is shown as it is. */
const CHANNEL_LABELS: Record<
  string,
  'channelQr' | 'channelEmbed' | 'channelApp' | 'channelCatalogue' | 'channelWeb' | 'channelUnknown'
> = {
  qr: 'channelQr',
  embed: 'channelEmbed',
  app: 'channelApp',
  catalogue: 'channelCatalogue',
  web: 'channelWeb',
  unknown: 'channelUnknown',
};

export default function ReportsPage() {
  const { orgId, location, me, role } = useSession();
  return <Reports key={[orgId, location.id, me.user.id, role].join('/')} />;
}

function Reports() {
  const editor = useCommissionEditor();
  const { t, locale } = useI18n();
  const channelLabel = (key: string): string => {
    const label = CHANNEL_LABELS[key];
    return label ? t.reports[label] : key;
  };
  const session = useSession();
  // A "Specjalista Pro" with "Raporty" only: no links to pages it does not have.
  const clientsOpen = can(session, 'frontDesk');
  const tag = useSalonTag();
  const clock = useClock();
  const tz = session.location.timezone;
  const today = todayIn(tz);
  const [period, setPeriod] = useState<Period>('thisMonth');
  const [custom, setCustom] = useState(() => rangeOf('thisMonth', today));
  const [loaded, setLoaded] = useState<{ url: string; report: SalonReport } | null>(null);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);
  /** Task 374: read the report again after a commission is saved. */
  const [reloads, setReloads] = useState(0);
  const range = period === 'custom' ? custom : rangeOf(period, today);
  // AU-C4: «Podsumowanie miesiąca» (feed, push, e-mail) opens «?from=YYYY-MM-DD&to=YYYY-MM-DD».
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const [from, to] = [query.get('from'), query.get('to')];
    const day = /^\d{4}-\d{2}-\d{2}$/;
    if (from && to && day.test(from) && day.test(to) && from <= to) {
      setPeriod('custom');
      setCustom({ from, to });
    }
  }, []);
  const granularity = granularityOf(range.from, range.to);
  const invalid =
    !range.from || !range.to || range.from > range.to || daysBetween(range.from, range.to) >= 366;
  /**
   * Task 715 (owner's rule: errors at the field): a wrong own period is said under the date it is
   * about — an empty date under itself, "Od" after "Do" or more than 366 days under "Do".
   */
  const dateProblem: { field: 'from' | 'to'; text: string } | null = !invalid
    ? null
    : !range.from
      ? { field: 'from', text: t.onboarding.fieldRequired }
      : !range.to
        ? { field: 'to', text: t.onboarding.fieldRequired }
        : { field: 'to', text: t.reports.tooLong };
  const dateInvalid = (field: 'from' | 'to') => ({
    'aria-invalid': dateProblem?.field === field || undefined,
    'aria-describedby': dateProblem?.field === field ? `report-${field}-error` : undefined,
  });

  // Task 225: only the report goes to the printer ("print-report" in globals.css).
  useEffect(() => {
    document.documentElement.classList.add('print-report');
    return () => document.documentElement.classList.remove('print-report');
  }, []);

  const url = `/v1/organizations/${session.orgId}/locations/${session.location.id}/reports?from=${range.from}&to=${range.to}&granularity=${granularity}`;
  const report = !invalid && loaded?.url === url ? loaded.report : null;

  useEffect(() => {
    // Returning to a previously selected period must wait for its fresh figures.
    setLoaded((previous) => (!invalid && previous?.url === url ? previous : null));
    setError('');
    if (invalid) return;
    let live = true;
    api<SalonReport>(url)
      .then((report) => live && setLoaded({ url, report }))
      .catch((err: unknown) => {
        if (!live) return;
        setLoaded(null);
        setError(errorText(t, err));
      });
    return () => {
      live = false;
    };
  }, [url, invalid, t, reloads]);

  /**
   * Task 30: every visit of the period as a CSV file the accountant opens in Excel.
   * Task 238: "till" — the cash journal of the period (owners and managers).
   * Task 392: "payout" — what each specialist earned: commission, tips, total (same people).
   * Task 422: "products" — every product sold at the visits of the period (same access as visits).
   * Task 455: "stock-history" — every change of the stock in the period (owners and managers).
   */
  /**
   * Task 793 (owner's rule: errors where the action is): a refused CSV file is said right under the
   * buttons at the top, with the pressed one described by it — not in the report below.
   */
  const [csvError, setCsvError] = useState<{ file: CsvFile; text: string } | null>(null);
  const csvDescribed = (file: CsvFile) =>
    csvError?.file === file ? { 'aria-describedby': 'report-csv-error' } : {};

  async function downloadCsv(file: CsvFile = 'visits') {
    setDownloading(true);
    setCsvError(null);
    try {
      const res = await apiResponse(
        `/v1/organizations/${session.orgId}/locations/${session.location.id}/reports/${file}-csv`,
        { query: { from: range.from, to: range.to, locale } },
      );
      const name =
        /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ??
        `${file}-${range.from}-${range.to}.csv`;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await res.blob());
      link.download = name;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    } catch (err) {
      setCsvError({ file, text: errorText(t, err) });
    } finally {
      setDownloading(false);
    }
  }

  const money = (hundredths: number) =>
    formatPrice(hundredths, report?.location.currency ?? session.location.currency, tag);
  /** Task 233: "+10,00 zł" / "−10,00 zł" / "0,00 zł". */
  const signedMoney = (hundredths: number) =>
    `${hundredths > 0 ? '+' : hundredths < 0 ? '−' : ''}${money(Math.abs(hundredths))}`;
  /** Task 237: "Wpłaty" / "Wypłaty" columns only when cash was put in or taken out. */
  const tillMoves =
    report?.tillCloses.days.some((d) => d.cashInGrosze > 0 || d.cashOutGrosze > 0) ?? false;
  /** Task 553: "Bez gotówki" column only when a counted day brought something not in cash. */
  const tillNonCash = report?.tillCloses.days.some((d) => d.nonCashGrosze > 0) ?? false;
  const totals = report?.totals;
  const notCancelled = totals
    ? totals.visits - totals.cancelledByClient - totals.cancelledBySalon
    : 0;
  const maxDay = Math.max(1, ...(report?.series.map((d) => d.revenueGrosze) ?? [1]));
  /** RP (08.12): "sty" / "Jan" under a month's column, the day of the month under a day's. */
  const pointLabel = (key: string, short: boolean) => {
    if (key.length === 7) {
      const [y, m] = key.split('-').map(Number) as [number, number];
      return new Intl.DateTimeFormat(tag, { timeZone: 'UTC', month: short ? 'short' : 'long' })
        .format(new Date(Date.UTC(y, m - 1, 1)))
        .concat(short ? '' : ` ${y}`);
    }
    return short ? String(Number(key.slice(8))) : formatDay(key, tag, { short: true });
  };
  const series = report?.series ?? [];
  /** Every month under its column; day numbers under every few columns, so 31 fit a phone. */
  const labelStep = report?.granularity === 'month' ? 1 : Math.max(1, Math.ceil(series.length / 8));
  const payouts = report?.payouts ?? [];
  const payoutsTotal = payouts.reduce((sum, p) => sum + p.payoutGrosze, 0);
  // Owner 08.12.2026: the commissions on services and on products.
  const commissionsTotal = payouts.reduce(
    (sum, p) => sum + p.commissionGrosze + p.productCommissionGrosze,
    0,
  );
  const percentText = (value: number | null) =>
    value === null
      ? t.reports.commissionNone
      : `${new Intl.NumberFormat(tag, { maximumFractionDigits: 1 }).format(value)}%`;
  const ranking = report?.servicesRanking;
  const maxRanked = Math.max(1, ...(ranking?.best.map((s) => s.completed) ?? [1]));
  const maxWeekday = Math.max(1, ...(report?.weekdays.map((d) => d.completed) ?? [1]));
  const previous = report?.previous;
  const occupancy = report?.occupancy;
  const ratings = report?.ratings;
  /** Task 213: stars with one decimal, "4,5". */
  const stars = (average: number) =>
    new Intl.NumberFormat(tag, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(
      average,
    );
  const maxStars = Math.max(1, ...(ratings?.stars ?? [1]));
  /** Task 216: "Godziny szczytu" — the hours that have visits on any day, and how many. */
  const busy = report?.busyHours ?? [];
  const busyRange = busy.length
    ? Array.from(
        { length: Math.max(...busy.map((b) => b.hour)) - Math.min(...busy.map((b) => b.hour)) + 1 },
        (_, i) => Math.min(...busy.map((b) => b.hour)) + i,
      )
    : [];
  const busyCell = (weekday: number, hour: number) =>
    busy.find((b) => b.weekday === weekday && b.hour === hour)?.visits ?? 0;
  /** "15" over a column; "3 PM" in the USA. */
  const hourText = (h: number) =>
    isTwelveHour(tag) ? clock(`${String(h).padStart(2, '0')}:00`).replace(':00', '') : String(h);
  const maxBusy = Math.max(1, ...busy.map((b) => b.visits));
  /** Task 141: minutes as hours, "12,5". */
  const hours = (minutes: number) =>
    new Intl.NumberFormat(tag, { maximumFractionDigits: 1 }).format(minutes / 60);
  const trend = (now: number, before: number | undefined) => {
    const c = before === undefined ? null : change(now, before);
    return c ? (
      <span className={c.up ? 'report-change report-change--up' : 'report-change'}>{c.text}</span>
    ) : null;
  };

  return (
    <>
      <div className="page-head">
        <h1>{t.reports.title}</h1>
        <div className="page-head__actions">
          <button
            type="button"
            className="btn btn--quiet btn--small"
            title={t.reports.printHint}
            disabled={!report || invalid}
            onClick={() => window.print()}
          >
            {t.reports.print}
          </button>
          <button
            type="button"
            className="btn btn--small"
            disabled={invalid || downloading}
            {...csvDescribed('visits')}
            onClick={() => void downloadCsv()}
          >
            {downloading ? t.reports.downloading : t.reports.csv}
          </button>
          {report?.scope === 'location' ? (
            // Task 238: the till's cash journal — only for those who see the whole salon.
            <button
              type="button"
              className="btn btn--quiet btn--small"
              title={t.reports.tillCsvHint}
              disabled={invalid || downloading}
              {...csvDescribed('till')}
              onClick={() => void downloadCsv('till')}
            >
              {t.reports.tillCsv}
            </button>
          ) : null}
          {report?.scope === 'location' ? (
            <button
              type="button"
              className="btn btn--quiet btn--small"
              title={t.reports.payoutCsvHint}
              disabled={invalid || downloading}
              {...csvDescribed('payout')}
              onClick={() => void downloadCsv('payout')}
            >
              {t.reports.payoutCsv}
            </button>
          ) : null}
          {report?.scope === 'location' ? (
            // Task 455: the stock's history — the salon's stock is for owners and managers.
            <button
              type="button"
              className="btn btn--quiet btn--small"
              title={t.reports.stockHistoryCsvHint}
              disabled={invalid || downloading}
              {...csvDescribed('stock-history')}
              onClick={() => void downloadCsv('stock-history')}
            >
              {t.reports.stockHistoryCsv}
            </button>
          ) : null}
          {report && report.products.quantity > 0 ? (
            // Task 422: only when something was sold in the period.
            <button
              type="button"
              className="btn btn--quiet btn--small"
              title={t.reports.productsCsvHint}
              disabled={invalid || downloading}
              {...csvDescribed('products')}
              onClick={() => void downloadCsv('products')}
            >
              {t.reports.productsCsv}
            </button>
          ) : null}
          {csvError ? (
            <span style={{ flexBasis: '100%' }}>
              <FieldError id="report-csv-error" text={csvError.text} />
            </span>
          ) : null}
        </div>
      </div>
      <div
        className="page report-sheet"
        style={{ gridTemplateColumns: 'minmax(0, 1fr)', overflowWrap: 'anywhere' }}
      >
        {report ? (
          <h2 className="print-only" data-testid="report-print-title">
            {t.reports.title} · {report.location.name}
          </h2>
        ) : null}
        <div className="tabs tabs--wrap print-hide" role="group" aria-label={t.reports.period}>
          {PERIODS.map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={period === p}
              onClick={() => {
                if (p === 'custom') setCustom(range);
                setPeriod(p);
              }}
            >
              {t.reports[p]}
            </button>
          ))}
        </div>
        {period === 'custom' ? (
          <div className="row print-hide">
            <label className="field">
              <span>{t.reports.from}</span>
              <input
                type="date"
                value={custom.from}
                max={today}
                {...dateInvalid('from')}
                onChange={(e) => setCustom({ ...custom, from: e.target.value })}
              />
              <FieldError
                id="report-from-error"
                text={dateProblem?.field === 'from' ? dateProblem.text : undefined}
              />
            </label>
            <label className="field">
              <span>{t.reports.to}</span>
              <input
                type="date"
                value={custom.to}
                {...dateInvalid('to')}
                onChange={(e) => setCustom({ ...custom, to: e.target.value })}
              />
              <FieldError
                id="report-to-error"
                text={dateProblem?.field === 'to' ? dateProblem.text : undefined}
              />
            </label>
          </div>
        ) : null}
        {report?.scope === 'own' ? <p className="note">{t.reports.ownHint}</p> : null}
        <ErrorBox>{error}</ErrorBox>

        {invalid ? null : !report || !totals ? (
          // Task 715: while the own period is wrong, the figures of the previous one are not shown.
          error ? null : (
            <Spinner />
          )
        ) : (
          <>
            <p className="small muted">
              {formatDay(report.from, tag, { short: true })} –{' '}
              {formatDay(report.to, tag, { short: true })}
            </p>
            {report.ownerEarningsGrosze !== null ? (
              // RP (08.12): what came in, what the owner keeps and what goes to the team.
              <div className="stats stats--earnings" data-testid="report-earnings">
                <div className="stat">
                  <span className="small muted">{t.reports.turnover}</span>
                  <b data-testid="report-turnover">
                    {money(totals.revenueGrosze + report.products.totalGrosze)}
                  </b>
                  <span className="small muted">
                    {fill(t.reports.turnoverSplit, {
                      services: money(totals.revenueGrosze),
                      products: money(report.products.totalGrosze),
                    })}
                  </span>
                </div>
                <div className="stat stat--accent">
                  <span className="small muted">{t.reports.ownerEarnings}</span>
                  <b data-testid="report-owner-earnings">{money(report.ownerEarningsGrosze)}</b>
                  <span className="small muted">{t.reports.ownerEarningsNote}</span>
                </div>
                <div className="stat">
                  <span className="small muted">{t.reports.teamPayouts}</span>
                  <b data-testid="report-team-payouts">{money(payoutsTotal)}</b>
                  <span className="small muted">
                    {fill(t.reports.teamPayoutsNote, {
                      commissions: money(commissionsTotal),
                      tips: money(report.tips.totalGrosze),
                    })}
                  </span>
                </div>
              </div>
            ) : null}
            {report.ownerEarningsGrosze !== null ? (
              <p className="small muted">{t.reports.earningsHint}</p>
            ) : null}
            <div className="stats" data-testid="report-totals">
              <div className="stat">
                <span className="small muted">{t.reports.revenue}</span>
                <b>
                  {money(totals.revenueGrosze)}{' '}
                  {trend(totals.revenueGrosze, previous?.revenueGrosze)}
                </b>
                <span className="small muted">
                  {fill(t.reports.paidCount, { n: String(totals.paid) })}
                </span>
              </div>
              <div className="stat">
                <span className="small muted">{t.reports.average}</span>
                <b>
                  {money(totals.averageTicketGrosze)}{' '}
                  {trend(totals.averageTicketGrosze, previous?.averageTicketGrosze)}
                </b>
                {totals.discountGrosze > 0 ? (
                  <span className="small muted">
                    {fill(t.reports.discounts, { amount: money(totals.discountGrosze) })}
                  </span>
                ) : null}
              </div>
              <div className="stat">
                <span className="small muted">{t.reports.completed}</span>
                <b>
                  {totals.completed} {trend(totals.completed, previous?.completed)}
                </b>
                <span className="small muted">
                  {fill(t.reports.upcoming, { n: String(totals.upcoming) })}
                </span>
              </div>
              <div className="stat">
                <span className="small muted">{t.reports.noShow}</span>
                <b>{totals.noShow}</b>
              </div>
              <div className="stat">
                <span className="small muted">{t.reports.cancelled}</span>
                <b>{totals.cancelledByClient + totals.cancelledBySalon}</b>
                <span className="small muted">
                  {fill(t.reports.cancelledSplit, {
                    client: String(totals.cancelledByClient),
                    salon: String(totals.cancelledBySalon),
                  })}
                </span>
              </div>
              <div className="stat">
                <span className="small muted">{t.reports.clients}</span>
                <b>
                  {totals.clients} {trend(totals.clients, previous?.clients)}
                </b>
                <span className="small muted">
                  {fill(t.reports.newClients, { n: String(totals.newClients) })}
                </span>
              </div>
              <div className="stat">
                <span className="small muted">{t.reports.online}</span>
                <b>{totals.online}</b>
                <span className="small muted">
                  {fill(t.reports.onlineShare, {
                    n: String(notCancelled ? Math.round((totals.online / notCancelled) * 100) : 0),
                  })}
                </span>
              </div>
            </div>
            {previous ? (
              <p className="small muted">
                {fill(t.reports.compared, {
                  from: formatDay(previous.from, tag, { short: true }),
                  to: formatDay(previous.to, tag, { short: true }),
                  revenue: money(previous.revenueGrosze),
                  visits: String(previous.completed),
                })}
              </p>
            ) : null}
            {report.salesTax ? (
              <p data-testid="report-sales-tax">
                {salesTaxWords(locale).collected}:{' '}
                <strong>{money(report.salesTax.totalGrosze)}</strong>
              </p>
            ) : null}
            <p className="small muted">{t.reports.revenueNote}</p>
            <p className="small muted">{t.reports.csvHint}</p>

            {series.length > 1 && totals.completed > 0 ? (
              // RP (08.12): revenue as columns, by day or by month (a year → 12 columns).
              <section className="section" data-testid="report-chart">
                <h2>
                  {report.granularity === 'month' ? t.reports.chartMonths : t.reports.chartDays}
                </h2>
                <div
                  className="report-chart"
                  role="img"
                  aria-label={
                    report.granularity === 'month' ? t.reports.chartMonths : t.reports.chartDays
                  }
                >
                  {series.map((p) => (
                    <span
                      key={p.key}
                      className="report-chart__col"
                      title={`${pointLabel(p.key, false)}: ${money(p.revenueGrosze)} · ${fill(t.reports.dayVisits, { n: String(p.completed) })}`}
                    >
                      <span
                        className="report-chart__bar"
                        style={{ height: `${(p.revenueGrosze / maxDay) * 100}%` }}
                      />
                    </span>
                  ))}
                </div>
                <div className="report-chart__labels" aria-hidden="true">
                  {series
                    .filter((_, i) => i % labelStep === 0)
                    .map((p, i) => (
                      <span
                        key={p.key}
                        style={{ flexGrow: Math.min(labelStep, series.length - i * labelStep) }}
                      >
                        {pointLabel(p.key, true)}
                      </span>
                    ))}
                </div>
              </section>
            ) : null}

            {payouts.length > 0 ? (
              // RP (08.12): "Wypłaty dla zespołu" — commission and tips of each specialist.
              <section className="section" data-testid="report-payouts">
                <h2>
                  {t.reports.teamPayouts}: {money(payoutsTotal)}
                </h2>
                <ol className="report-payouts">
                  {payouts.map((p) => (
                    <li key={p.staffId}>
                      <span className="report-payouts__head">
                        <strong>{p.name}</strong>
                        <strong>{money(p.payoutGrosze)}</strong>
                      </span>
                      <span className="small muted">
                        {fill(t.reports.payoutRow, {
                          n: String(p.servicesCount),
                          revenue: money(p.revenueGrosze),
                          commission:
                            // No percent beside an amount that steps by monthly revenue gave.
                            p.commissionPercent !== null
                              ? `${percentText(p.commissionPercent)} = ${money(p.commissionGrosze)}`
                              : p.commissionGrosze
                                ? money(p.commissionGrosze)
                                : t.reports.commissionNone,
                          tips: money(p.tipsGrosze),
                        })}
                        {/* Owner 08.12.2026: the commission on the products sold at the visits. */}
                        {p.productCommissionPercent !== 0
                          ? fill(t.reports.payoutRowProducts, {
                              products: money(p.productsGrosze),
                              commission:
                                p.productCommissionPercent === null
                                  ? money(p.productCommissionGrosze)
                                  : `${percentText(p.productCommissionPercent)} = ${money(p.productCommissionGrosze)}`,
                            })
                          : null}
                      </span>
                    </li>
                  ))}
                </ol>
              </section>
            ) : null}

            {ranking && ranking.best.length > 0 ? (
              // RP (08.12): "Najlepsze / Najsłabsze usługi" — by visits that took place.
              <section className="section" data-testid="report-ranking">
                {(
                  [
                    ['best', t.reports.bestServices, ranking.best],
                    ['worst', t.reports.worstServices, ranking.worst],
                  ] as const
                )
                  .filter(([, , rows]) => rows.length > 0)
                  .map(([key, title, rows]) => (
                    <div key={key} data-testid={`report-ranking-${key}`}>
                      <h2>{title}</h2>
                      <ol className="report-days">
                        {rows.map((s) => (
                          <li key={s.id}>
                            <span className="small">{s.name}</span>
                            <span className="report-bar" aria-hidden="true">
                              <span style={{ width: `${(s.completed / maxRanked) * 100}%` }} />
                            </span>
                            <span className="small">
                              {fill(t.reports.dayVisits, { n: String(s.completed) })}
                              <span className="muted"> · {money(s.revenueGrosze)}</span>
                            </span>
                          </li>
                        ))}
                      </ol>
                    </div>
                  ))}
                {ranking.unsold.length > 0 ? (
                  <p className="small" data-testid="report-ranking-unsold">
                    {fill(t.reports.unsoldServices, {
                      names: ranking.unsold.map((s) => s.name).join(', '),
                    })}
                  </p>
                ) : null}
                <p className="small muted">{t.reports.rankingHint}</p>
              </section>
            ) : null}

            {occupancy && occupancy.staff.length > 0 ? (
              <section className="section" data-testid="report-occupancy">
                <h2>
                  {t.reports.occupancy}: {occupancy.percent}%
                </h2>
                <ol className="report-days">
                  {occupancy.staff.map((s) => (
                    <li key={s.id}>
                      <span className="small">{s.displayName}</span>
                      <span
                        className="report-bar"
                        role="meter"
                        aria-label={s.displayName}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={s.percent}
                      >
                        <span style={{ width: `${Math.min(100, s.percent)}%` }} />
                      </span>
                      <span className="small">
                        {s.percent}%
                        <span className="muted">
                          {' '}
                          ·{' '}
                          {fill(t.reports.occupancyHours, {
                            booked: hours(s.bookedMinutes),
                            work: hours(s.workMinutes),
                          })}
                          {s.revenuePerHourGrosze !== null ? (
                            <>
                              {' '}
                              ·{' '}
                              <span data-testid="report-occupancy-per-hour">
                                {fill(t.reports.occupancyPerHour, {
                                  money: money(s.revenuePerHourGrosze),
                                })}
                              </span>
                            </>
                          ) : null}
                        </span>
                      </span>
                    </li>
                  ))}
                </ol>
                {occupancy.revenuePerHourGrosze !== null ? (
                  <p data-testid="report-occupancy-per-hour-total">
                    {fill(t.reports.occupancyPerHour, {
                      money: money(occupancy.revenuePerHourGrosze),
                    })}
                  </p>
                ) : null}
                <p className="small muted">{t.reports.occupancyHint}</p>
                <p className="small muted">{t.reports.occupancyPerHourHint}</p>
              </section>
            ) : null}

            {report.payments.length > 0 || report.bonusPayment || report.counterSales ? (
              <section className="section" data-testid="report-payments">
                <h2>{t.reports.payments}</h2>
                <ol className="report-days">
                  {report.bonusPayment ? (
                    <li>
                      <span>{t.loyalty.bonusTender}</span>
                      <strong>
                        {money(
                          report.bonusPayment.serviceGrosze + report.bonusPayment.productsGrosze,
                        )}
                      </strong>
                    </li>
                  ) : null}
                  {report.payments.map((p) => {
                    const name =
                      p.method === 'unknown'
                        ? t.reports.paymentsUnknown
                        : t.appointment.paymentMethods[p.method];
                    const share =
                      totals.revenueGrosze > 0
                        ? Math.round((p.revenueGrosze / totals.revenueGrosze) * 100)
                        : 0;
                    return (
                      <li key={p.method}>
                        <span className="small">{name}</span>
                        <span
                          className="report-bar"
                          role="meter"
                          aria-label={name}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={share}
                        >
                          <span style={{ width: `${share}%` }} />
                        </span>
                        <span className="small">
                          {money(p.revenueGrosze)}
                          <span className="muted">
                            {' '}
                            · {fill(t.reports.dayVisits, { n: String(p.paid) })}
                          </span>
                        </span>
                      </li>
                    );
                  })}
                  {report.counterSales?.payments.map((p) => (
                    <li key={`counter-${p.method}`}>
                      <span className="small">
                        {t.reports.counterSale} · {t.appointment.paymentMethods[p.method]}
                      </span>
                      <span className="small">{money(p.amountGrosze)}</span>
                    </li>
                  ))}
                </ol>
                <p className="small muted">{t.reports.paymentsHint}</p>
              </section>
            ) : null}

            {report.tips.totalGrosze > 0 ? (
              <section className="section" data-testid="report-tips">
                <h2>
                  {t.reports.tips}: {money(report.tips.totalGrosze)}
                </h2>
                <ol className="report-days">
                  {report.tips.staff.map((s) => {
                    const share = Math.round((s.tipsGrosze / report.tips.totalGrosze) * 100);
                    return (
                      <li key={s.id}>
                        <span className="small">{s.displayName}</span>
                        <span
                          className="report-bar"
                          role="meter"
                          aria-label={s.displayName}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={share}
                        >
                          <span style={{ width: `${share}%` }} />
                        </span>
                        <span className="small">
                          {money(s.tipsGrosze)}
                          <span className="muted">
                            {' '}
                            · {fill(t.reports.tipsVisits, { n: String(s.visits) })}
                          </span>
                        </span>
                      </li>
                    );
                  })}
                </ol>
                <p className="small muted">{t.reports.tipsHint}</p>
              </section>
            ) : null}

            {report.products.totalGrosze > 0 ? (
              // Task 395: products sold at the visits — not part of the visit revenue.
              <section className="section" data-testid="report-products">
                <h2>{fill(t.reports.products, { amount: money(report.products.totalGrosze) })}</h2>
                <ol className="report-days">
                  {report.products.items.map((item) => (
                    <li key={item.name}>
                      <span className="small">{item.name}</span>
                      <span className="small">
                        {fill(t.reports.productsRow, {
                          n: String(item.quantity),
                          amount: money(item.totalGrosze),
                        })}
                        {item.marginGrosze === null
                          ? ''
                          : ` · ${fill(t.reports.marginItem, { amount: money(item.marginGrosze) })}`}
                      </span>
                    </li>
                  ))}
                </ol>
                {report.products.staff.length > 1 ? (
                  <p className="small">
                    {report.products.staff
                      .map((s) => `${s.displayName}: ${money(s.totalGrosze)}`)
                      .join(' · ')}
                  </p>
                ) : null}
                {report.products.suppliers.some((x) => x.supplier !== null) ? (
                  // Task 472: the same sales by supplier — whose products sell (not a heading:
                  // the section has one).
                  <>
                    <p className="small">
                      <strong>{t.reports.deliveriesBySupplier}</strong>
                    </p>
                    <ol className="report-days" data-testid="report-products-suppliers">
                      {report.products.suppliers.map((group) => (
                        <li key={group.supplier ?? ''}>
                          <span className="small">
                            {group.supplier ?? t.reports.deliveriesNoSupplier}
                          </span>
                          <span className="small">
                            {fill(t.reports.productsRow, {
                              n: String(group.quantity),
                              amount: money(group.totalGrosze),
                            })}
                            {group.marginGrosze === null
                              ? ''
                              : ` · ${fill(t.reports.marginItem, { amount: money(group.marginGrosze) })}`}
                          </span>
                        </li>
                      ))}
                    </ol>
                  </>
                ) : null}
                {report.products.margin ? (
                  // Task 449: "Marża" — only pieces sold with a purchase price.
                  <p className="small" data-testid="report-products-margin">
                    {fill(
                      report.products.margin.withoutVat ? t.reports.marginNet : t.reports.margin,
                      {
                        amount: money(report.products.margin.marginGrosze),
                        n: String(report.products.margin.quantity),
                        sales: money(report.products.margin.salesGrosze),
                        cost: money(report.products.margin.costGrosze),
                      },
                    )}
                  </p>
                ) : null}
                <p className="small muted">{t.reports.productsHint}</p>
              </section>
            ) : null}

            {report.writeOffs.quantity > 0 ? (
              // Task 446: pieces used in the salon, damaged or lost — at today's prices.
              <section className="section" data-testid="report-write-offs">
                <h2>
                  {fill(t.reports.writeOffs, {
                    amount: money(report.writeOffs.valueGrosze),
                    n: String(report.writeOffs.quantity),
                  })}
                </h2>
                <ol className="report-days">
                  {report.writeOffs.items.map((item) => (
                    <li key={item.name}>
                      <span className="small">{item.name}</span>
                      <span className="small">
                        {fill(t.reports.productsRow, {
                          n: String(item.quantity),
                          amount: money(item.valueGrosze),
                        })}
                      </span>
                    </li>
                  ))}
                </ol>
                <p className="small muted">{t.reports.writeOffsHint}</p>
              </section>
            ) : null}

            {report.deliveries.quantity > 0 ? (
              // Task 452: pieces that arrived from suppliers — at today's purchase prices.
              <section className="section" data-testid="report-deliveries">
                <h2>{fill(t.reports.deliveries, { n: String(report.deliveries.quantity) })}</h2>
                <ol className="report-days">
                  {report.deliveries.items.map((item) => (
                    <li key={item.name}>
                      <span className="small">{item.name}</span>
                      <span className="small">
                        {item.costGrosze === null
                          ? fill(t.reports.deliveriesPieces, { n: String(item.quantity) })
                          : fill(t.reports.deliveriesRow, {
                              n: String(item.quantity),
                              amount: money(item.costGrosze),
                            })}
                      </span>
                    </li>
                  ))}
                </ol>
                {report.deliveries.costGrosze !== null ? (
                  <p className="small" data-testid="report-deliveries-cost">
                    {fill(t.reports.deliveriesCost, {
                      amount: money(report.deliveries.costGrosze),
                    })}
                  </p>
                ) : null}
                {report.deliveries.suppliers.some((x) => x.supplier !== null) ? (
                  // Task 468: the same pieces by supplier — how much came from whom.
                  <>
                    <h3 className="small">{t.reports.deliveriesBySupplier}</h3>
                    <ol className="report-days" data-testid="report-deliveries-suppliers">
                      {report.deliveries.suppliers.map((group) => (
                        <li key={group.supplier ?? ''}>
                          <span className="small">
                            {group.supplier ?? t.reports.deliveriesNoSupplier}
                          </span>
                          <span className="small">
                            {group.costGrosze === null
                              ? fill(t.reports.deliveriesPieces, { n: String(group.quantity) })
                              : fill(t.reports.deliveriesRow, {
                                  n: String(group.quantity),
                                  amount: money(group.costGrosze),
                                })}
                          </span>
                        </li>
                      ))}
                    </ol>
                  </>
                ) : null}
                <p className="small muted">{t.reports.deliveriesHint}</p>
              </section>
            ) : null}

            {report.stocktakes.missingQuantity + report.stocktakes.extraQuantity > 0 ? (
              // Task 459: what the stocktakes found missing or extra — at today's prices.
              <section className="section" data-testid="report-stocktakes">
                <h2>
                  {fill(t.reports.stocktakes, {
                    missing: String(report.stocktakes.missingQuantity),
                    missingAmount: money(report.stocktakes.missingGrosze),
                    extra: String(report.stocktakes.extraQuantity),
                    extraAmount: money(report.stocktakes.extraGrosze),
                  })}
                </h2>
                <ol className="report-days">
                  {report.stocktakes.items.map((item) => (
                    <li key={item.name}>
                      <span className="small">{item.name}</span>
                      <span className="small">
                        {[
                          item.missing > 0
                            ? fill(t.reports.stocktakesMissing, {
                                n: String(item.missing),
                                amount: money(item.missingGrosze),
                              })
                            : '',
                          item.extra > 0
                            ? fill(t.reports.stocktakesExtra, {
                                n: String(item.extra),
                                amount: money(item.extraGrosze),
                              })
                            : '',
                        ]
                          .filter(Boolean)
                          .join(', ')}
                      </span>
                    </li>
                  ))}
                </ol>
                <p className="small muted">{t.reports.stocktakesHint}</p>
              </section>
            ) : null}

            {report.idleProducts.items.length > 0 ? (
              // Task 460: counted products on the shelf that no visit of the period sold.
              <section className="section" data-testid="report-idle-products">
                <h2>
                  {fill(t.reports.idleProducts, {
                    n: String(report.idleProducts.quantity),
                    amount: money(report.idleProducts.valueGrosze),
                  })}
                </h2>
                <ol className="report-days">
                  {report.idleProducts.items.map((item) => (
                    <li key={item.name}>
                      <span className="small">{item.name}</span>
                      <span className="small">
                        {fill(t.reports.idleProductsItem, {
                          n: String(item.stock),
                          amount: money(item.valueGrosze),
                        })}
                        {' · '}
                        {item.lastSoldOn
                          ? fill(t.reports.idleProductsLast, {
                              day: formatDay(item.lastSoldOn, tag, { short: true }),
                            })
                          : t.reports.idleProductsNever}
                      </span>
                    </li>
                  ))}
                </ol>
                <p className="small muted">{t.reports.idleProductsHint}</p>
              </section>
            ) : null}

            {report.giftVouchers.sold > 0 ||
            report.giftVouchers.payments > 0 ||
            report.giftVouchers.activeBalanceGrosze > 0 ||
            report.giftVouchers.expired > 0 ? (
              // Task 493: gift vouchers sold and paid with in the period, what is left today.
              <section className="section" data-testid="report-gift-vouchers">
                <h2>{t.reports.vouchersTitle}</h2>
                <ol className="report-days">
                  <li>
                    <span className="small">
                      {fill(t.reports.vouchersSold, {
                        n: String(report.giftVouchers.sold),
                        amount: money(report.giftVouchers.soldGrosze),
                      })}
                    </span>
                  </li>
                  {/* Task 551: how the clients paid for the vouchers sold. */}
                  {report.giftVouchers.soldByPayment.map((p) => (
                    <li key={p.method} data-testid="report-vouchers-sold-by">
                      <span className="small muted">
                        {fill(t.reports.vouchersSoldBy, {
                          method:
                            p.method === 'unknown'
                              ? t.reports.paymentsUnknown
                              : t.appointment.paymentMethods[p.method],
                          n: String(p.sold),
                          amount: money(p.soldGrosze),
                        })}
                      </span>
                    </li>
                  ))}
                  <li>
                    <span className="small">
                      {fill(t.reports.vouchersPaid, {
                        n: String(report.giftVouchers.payments),
                        amount: money(report.giftVouchers.paidGrosze),
                      })}
                    </span>
                  </li>
                  <li>
                    <span className="small">
                      {fill(t.reports.vouchersLeft, {
                        amount: money(report.giftVouchers.activeBalanceGrosze),
                      })}
                    </span>
                  </li>
                  {report.giftVouchers.expired > 0 ? (
                    // Task 551: what was left on the vouchers whose last day passed in the period.
                    <li data-testid="report-vouchers-expired">
                      <span className="small">
                        {fill(t.reports.vouchersExpired, {
                          n: String(report.giftVouchers.expired),
                          amount: money(report.giftVouchers.expiredGrosze),
                        })}
                      </span>
                    </li>
                  ) : null}
                </ol>
                <p className="small muted">{t.reports.vouchersHint}</p>
              </section>
            ) : null}

            {report.discounts.totalGrosze > 0 ? (
              // Task 304: what the salon gave away — coupons, tier discounts and happy hours.
              <section className="section" data-testid="report-discounts">
                <h2>
                  {fill(t.reports.discountKinds, { amount: money(report.discounts.totalGrosze) })}
                </h2>
                <ol className="report-days">
                  {report.discounts.kinds
                    .filter((k) => k.visits > 0)
                    .map((k) => {
                      const name = t.reports[DISCOUNT_LABELS[k.key]];
                      const share = Math.round((k.grosze / report.discounts.totalGrosze) * 100);
                      return (
                        <li key={k.key}>
                          <span className="small">{name}</span>
                          <span
                            className="report-bar"
                            role="meter"
                            aria-label={name}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={share}
                          >
                            <span style={{ width: `${share}%` }} />
                          </span>
                          <span className="small">
                            {fill(t.reports.discountRow, {
                              amount: money(k.grosze),
                              n: String(k.visits),
                            })}
                          </span>
                        </li>
                      );
                    })}
                </ol>
                <p className="small muted">{t.reports.discountHint}</p>
              </section>
            ) : null}

            {report.tillCloses.days.length > 0 ? (
              // Task 233: the days of the period whose till was counted ("Zamknij kasę", task 232).
              <section className="section" data-testid="report-till-closes">
                <h2>{t.reports.tillCloses}</h2>
                <div className="report-table-wrap">
                  <table className="report-table">
                    <thead>
                      <tr>
                        <th scope="col">{t.reports.colDay}</th>
                        <th scope="col">{t.reports.colCashVisits}</th>
                        {tillMoves ? (
                          <>
                            <th scope="col">{t.reports.colCashIn}</th>
                            <th scope="col">{t.reports.colCashOut}</th>
                          </>
                        ) : null}
                        <th scope="col">{t.reports.colCounted}</th>
                        <th scope="col">{t.reports.colDifference}</th>
                        {tillNonCash ? <th scope="col">{t.reports.colNonCash}</th> : null}
                      </tr>
                    </thead>
                    <tbody>
                      {report.tillCloses.days.map((d) => (
                        <tr key={d.date}>
                          <th scope="row">{formatDay(d.date, tag)}</th>
                          <td>{money(d.expectedCashGrosze)}</td>
                          {tillMoves ? (
                            <>
                              <td>{money(d.cashInGrosze)}</td>
                              <td>{money(d.cashOutGrosze)}</td>
                            </>
                          ) : null}
                          <td>{money(d.countedCashGrosze)}</td>
                          <td>{signedMoney(d.differenceGrosze)}</td>
                          {tillNonCash ? <td>{money(d.nonCashGrosze)}</td> : null}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="small" data-testid="report-till-total">
                  {fill(t.reports.tillClosesTotal, {
                    sum: signedMoney(report.tillCloses.differenceGrosze),
                  })}
                </p>
                <p className="small muted">{t.reports.tillClosesHint}</p>
              </section>
            ) : null}

            {ratings && ratings.average !== null ? (
              <section className="section" data-testid="report-ratings">
                <h2>
                  {t.reports.ratings}: ★ {stars(ratings.average)}
                </h2>
                <p className="small muted">
                  {fill(t.reports.ratingsCount, { n: String(ratings.reviews) })}
                </p>
                <ol className="report-days">
                  {[5, 4, 3, 2, 1].map((n) => {
                    const count = ratings.stars[n - 1] ?? 0;
                    return (
                      <li key={n}>
                        <span className="small">{'★'.repeat(n)}</span>
                        <span
                          className="report-bar"
                          role="meter"
                          aria-label={`${n} ★`}
                          aria-valuemin={0}
                          aria-valuemax={ratings.reviews}
                          aria-valuenow={count}
                        >
                          <span style={{ width: `${(count / maxStars) * 100}%` }} />
                        </span>
                        <span className="small">{count}</span>
                      </li>
                    );
                  })}
                </ol>
                {ratings.staff.length > 0 && report?.scope !== 'own' ? (
                  <ul className="report-ratings-staff">
                    {ratings.staff.map((s) => (
                      <li key={s.id}>
                        <span>{s.displayName}</span>
                        <span className="small muted">
                          {fill(t.reports.ratingsStaff, {
                            stars: stars(s.average),
                            n: String(s.reviews),
                          })}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {ratings.services.length > 0 ? (
                  <>
                    <h3 className="small">{t.reports.ratingsServices}</h3>
                    <ul className="report-ratings-staff" aria-label={t.reports.ratingsServices}>
                      {ratings.services.map((s) => (
                        <li key={s.id}>
                          <span>{s.name}</span>
                          <span className="small muted">
                            {fill(t.reports.ratingsStaff, {
                              stars: stars(s.average),
                              n: String(s.reviews),
                            })}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : null}
                <p className="small muted">{t.reports.ratingsHint}</p>
              </section>
            ) : null}

            {report && report.rebooking.clients > 0 ? (
              <section className="section" data-testid="report-rebooking">
                <h2>
                  {t.reports.rebooking}: {report.rebooking.percent}%
                </h2>
                <p className="small muted">
                  {fill(t.reports.rebookingCount, {
                    rebooked: String(report.rebooking.rebooked),
                    clients: String(report.rebooking.clients),
                  })}
                </p>
                {report.scope !== 'own' ? (
                  <ol className="report-days">
                    {report.rebooking.staff.map((s) => (
                      <li key={s.id}>
                        <span className="small">{s.displayName}</span>
                        <span
                          className="report-bar"
                          role="meter"
                          aria-label={s.displayName}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={s.percent}
                        >
                          <span style={{ width: `${Math.min(100, s.percent)}%` }} />
                        </span>
                        <span className="small">
                          {s.percent}%
                          <span className="muted">
                            {' '}
                            ·{' '}
                            {fill(t.reports.rebookingCount, {
                              rebooked: String(s.rebooked),
                              clients: String(s.clients),
                            })}
                          </span>
                        </span>
                      </li>
                    ))}
                  </ol>
                ) : null}
                <p className="small muted">{t.reports.rebookingHint}</p>
              </section>
            ) : null}

            {report && report.newcomers.clients > 0 ? (
              <section className="section" data-testid="report-newcomers">
                <h2>
                  {t.reports.newcomers}: {report.newcomers.percent}%
                </h2>
                <span
                  className="report-bar"
                  role="meter"
                  aria-label={t.reports.newcomers}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={report.newcomers.percent}
                >
                  <span style={{ width: `${Math.min(100, report.newcomers.percent)}%` }} />
                </span>
                <p className="small muted">
                  {fill(t.reports.newcomersCount, {
                    returned: String(report.newcomers.returned),
                    booked: String(report.newcomers.booked),
                    clients: String(report.newcomers.clients),
                  })}
                </p>
                {report.scope !== 'own' && report.newcomers.staff.length > 1 ? (
                  <ul className="small">
                    {report.newcomers.staff.map((s) => (
                      <li key={s.id}>
                        {s.displayName}:{' '}
                        {fill(t.reports.newcomersCount, {
                          returned: String(s.returned),
                          booked: String(s.booked),
                          clients: String(s.clients),
                        })}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {report.scope !== 'own' && clientsOpen ? (
                  <p className="small">
                    <Link href={`/${locale}/app/clients?new=1`}>{t.reports.newcomersList}</Link>
                  </p>
                ) : null}
                <p className="small muted">{t.reports.newcomersHint}</p>
              </section>
            ) : null}

            {report && report.returnInterval.intervals > 0 ? (
              <section className="section" data-testid="report-return-interval">
                <h2>{t.reports.returnInterval}</h2>
                <p>
                  {fill(t.reports.returnIntervalCount, {
                    median: String(report.returnInterval.medianDays),
                    average: String(report.returnInterval.averageDays),
                    n: String(report.returnInterval.intervals),
                  })}
                </p>
                {report.scope !== 'own' && report.returnInterval.staff.length > 1 ? (
                  <ul className="small">
                    {report.returnInterval.staff.map((s) => (
                      <li key={s.id}>
                        {s.displayName}:{' '}
                        {fill(t.reports.returnIntervalCount, {
                          median: String(s.medianDays),
                          average: String(s.averageDays),
                          n: String(s.intervals),
                        })}
                      </li>
                    ))}
                  </ul>
                ) : null}
                <p className="small muted">{t.reports.returnIntervalHint}</p>
              </section>
            ) : null}

            {report && report.scope !== 'own' && report.overdueClients > 0 ? (
              <section className="section" data-testid="report-overdue">
                <h2>⏰ {fill(t.reports.overdueClients, { n: String(report.overdueClients) })}</h2>
                {clientsOpen ? (
                  <p className="small">
                    <Link href={`/${locale}/app/clients?overdue=1`}>
                      {t.reports.overdueClientsList}
                    </Link>
                  </p>
                ) : null}
                <p className="small muted">{t.reports.overdueClientsHint}</p>
              </section>
            ) : null}

            {report && report.scope !== 'own' && report.noShowClients > 0 ? (
              <section className="section" data-testid="report-no-shows">
                <h2>🚫 {fill(t.reports.noShowClients, { n: String(report.noShowClients) })}</h2>
                {clientsOpen ? (
                  <p className="small">
                    <Link href={`/${locale}/app/clients?noShows=1`}>
                      {t.reports.noShowClientsList}
                    </Link>
                  </p>
                ) : null}
                <p className="small muted">{t.reports.noShowClientsHint}</p>
              </section>
            ) : null}

            {report && report.scope !== 'own' && report.onceClients > 0 ? (
              <section className="section" data-testid="report-once">
                <h2>👋 {fill(t.reports.onceClients, { n: String(report.onceClients) })}</h2>
                {clientsOpen ? (
                  <p className="small">
                    <Link href={`/${locale}/app/clients?once=1`}>{t.reports.onceClientsList}</Link>
                  </p>
                ) : null}
                <p className="small muted">{t.reports.onceClientsHint}</p>
              </section>
            ) : null}

            {report && report.scope !== 'own' && report.marketing.clients > 0 ? (
              <section className="section" data-testid="report-marketing">
                <h2>
                  {t.reports.marketing}: {report.marketing.percent}%
                </h2>
                <span
                  className="report-bar"
                  role="meter"
                  aria-label={t.reports.marketing}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={report.marketing.percent}
                >
                  <span style={{ width: `${Math.min(100, report.marketing.percent)}%` }} />
                </span>
                <p className="small muted">
                  {fill(t.reports.marketingCount, {
                    consented: String(report.marketing.consented),
                    clients: String(report.marketing.clients),
                  })}
                  {' · '}
                  {fill(t.reports.marketingNew, { n: String(report.marketing.newInPeriod) })}
                  {report.marketing.unsubscribed > 0
                    ? ` · ${fill(t.reports.marketingUnsubscribed, {
                        n: String(report.marketing.unsubscribed),
                      })}`
                    : null}
                </p>
                <p className="small muted">{t.reports.marketingHint}</p>
              </section>
            ) : null}

            {totals.visits === 0 ? (
              <>
                <p className="note">{t.reports.empty}</p>
                <Commissions
                  editor={editor}
                  report={report}
                  localeTag={tag}
                  onSaved={() => setReloads((n) => n + 1)}
                />
              </>
            ) : (
              <>
                {(
                  [
                    ['byStaff', report.staff.map((s) => ({ ...s, name: s.displayName }))],
                    ['byService', report.services],
                    // Task 256: by price-list category, when the price list is grouped.
                    [
                      'byCategory',
                      report.categories.map((c) => ({
                        ...c,
                        id: c.id ?? 'none',
                        name: c.name ?? t.reports.noCategory,
                      })),
                    ],
                  ] as const
                )
                  .filter(([, rows]) => rows.length > 0)
                  .map(([key, rows]) => (
                    <section key={key} className="section" data-testid={`report-${key}`}>
                      <h2>{t.reports[key]}</h2>
                      <div className="report-table-wrap">
                        <table className="report-table">
                          <thead>
                            <tr>
                              <th scope="col" style={{ minWidth: '8em' }}>
                                {t.reports.colName}
                              </th>
                              <th scope="col">{t.reports.colCompleted}</th>
                              <th scope="col">{t.reports.colNoShow}</th>
                              <th scope="col">{t.reports.colCancelled}</th>
                              <th scope="col">{t.reports.colRevenue}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {rows.map((r) => (
                              <tr key={r.id}>
                                <th scope="row">{r.name}</th>
                                <td>{r.completed}</td>
                                <td>
                                  {r.noShow}
                                  {r.noShow > 0 ? (
                                    <span className="small muted">
                                      {' '}
                                      ({Math.round((r.noShow / (r.completed + r.noShow)) * 100)}%)
                                    </span>
                                  ) : null}
                                </td>
                                <td>
                                  {r.cancelledByClient + r.cancelledBySalon}
                                  {r.cancelledByClient + r.cancelledBySalon > 0 ? (
                                    <div className="small muted">
                                      {fill(t.reports.cancelledSplit, {
                                        client: String(r.cancelledByClient),
                                        salon: String(r.cancelledBySalon),
                                      })}
                                    </div>
                                  ) : null}
                                </td>
                                <td>{money(r.revenueGrosze)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  ))}

                {/* Task 374: "Prowizje" — the percents' setting, after the specialists' revenue. */}
                <Commissions
                  editor={editor}
                  report={report}
                  localeTag={tag}
                  onSaved={() => setReloads((n) => n + 1)}
                />

                {report.topClients.length > 0 ? (
                  <section className="section" data-testid="report-top-clients">
                    <h2>{t.reports.topClients}</h2>
                    <div className="report-table-wrap">
                      <table className="report-table">
                        <thead>
                          <tr>
                            <th scope="col" style={{ minWidth: '8em' }}>
                              {t.reports.colClient}
                            </th>
                            <th scope="col">{t.reports.colCompleted}</th>
                            <th scope="col">{t.reports.colRevenue}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {report.topClients.map((c) => (
                            <tr key={c.id}>
                              <th scope="row">
                                {clientsOpen ? (
                                  <Link
                                    href={`/${locale}/app/clients?open=${encodeURIComponent(c.id)}`}
                                  >
                                    {c.name}
                                  </Link>
                                ) : (
                                  c.name
                                )}
                              </th>
                              <td>{c.completed}</td>
                              <td>{money(c.revenueGrosze)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <p className="small muted">{t.reports.topClientsHint}</p>
                  </section>
                ) : null}

                {report.unbookedServices.length > 0 ? (
                  <section className="section" data-testid="report-unbooked">
                    <h2>{t.reports.unbooked}</h2>
                    <ul className="report-unbooked">
                      {report.unbookedServices.map((s) => (
                        <li key={s.id}>
                          <span>{s.name}</span>
                          {s.categoryName ? (
                            <span className="small muted"> · {s.categoryName}</span>
                          ) : null}
                          <span className="small muted"> · {money(s.priceGrosze)}</span>
                        </li>
                      ))}
                    </ul>
                    <p className="small muted">
                      {t.reports.unbookedHint}{' '}
                      {can(session, 'manageServices') ? (
                        <Link href={`/${locale}/app/services`}>{t.reports.unbookedLink}</Link>
                      ) : null}
                    </p>
                  </section>
                ) : null}

                <section className="section">
                  <h2>{t.reports.byWeekday}</h2>
                  <ol className="report-days">
                    {weekDays(tz)
                      .flatMap((n) => report.weekdays.filter((d) => d.weekday === n))
                      .map((d) => (
                        <li key={d.weekday}>
                          <span className="small">{weekdayName(d.weekday, tag)}</span>
                          <span className="report-bar" aria-hidden="true">
                            <span style={{ width: `${(d.completed / maxWeekday) * 100}%` }} />
                          </span>
                          <span className="small">
                            {fill(t.reports.dayVisits, { n: String(d.completed) })}
                            <span className="muted">
                              {' '}
                              · {d.revenueGrosze ? money(d.revenueGrosze) : '—'}
                              {d.noShow
                                ? ` · ${fill(t.reports.weekdayNoShow, { n: String(d.noShow) })}`
                                : ''}
                            </span>
                          </span>
                        </li>
                      ))}
                  </ol>
                  <p className="small muted">{t.reports.weekdayHint}</p>
                </section>

                {report.leadTime.visits > 0 ? (
                  <section className="section" data-testid="report-lead-time">
                    <h2>
                      {fill(t.reports.leadTime, { n: String(report.leadTime.medianDays ?? 0) })}
                    </h2>
                    <ol className="report-days">
                      {report.leadTime.buckets.map((b) => (
                        <li key={b.key}>
                          <span className="small">{t.reports[LEAD_LABELS[b.key]]}</span>
                          <span className="report-bar" aria-hidden="true">
                            <span
                              style={{ width: `${(b.visits / report.leadTime.visits) * 100}%` }}
                            />
                          </span>
                          <span className="small">
                            {fill(t.reports.dayVisits, { n: String(b.visits) })}
                            {b.online > 0 ? (
                              <span className="muted">
                                {' '}
                                · {fill(t.reports.leadOnline, { n: String(b.online) })}
                              </span>
                            ) : null}
                          </span>
                        </li>
                      ))}
                    </ol>
                    <p className="small muted">{t.reports.leadHint}</p>
                  </section>
                ) : null}

                {report.cancelNotice.cancelled > 0 ? (
                  <section className="section" data-testid="report-cancel-notice">
                    <h2>{t.reports.cancelNotice}</h2>
                    <ol className="report-days">
                      {report.cancelNotice.buckets.map((b) => (
                        <li key={b.key}>
                          <span className="small">{t.reports[NOTICE_LABELS[b.key]]}</span>
                          <span className="report-bar" aria-hidden="true">
                            <span
                              style={{
                                width: `${(b.cancelled / report.cancelNotice.cancelled) * 100}%`,
                              }}
                            />
                          </span>
                          <span className="small">
                            {fill(t.reports.noticeCancelled, { n: String(b.cancelled) })}
                          </span>
                        </li>
                      ))}
                    </ol>
                    <p className="small muted">{t.reports.noticeHint}</p>
                  </section>
                ) : null}

                {report.channels.online > 0 ? (
                  <section className="section" data-testid="report-channels">
                    <h2>{t.reports.channels}</h2>
                    <ol className="report-days">
                      {report.channels.items.map((c) => (
                        <li key={c.key} data-channel={c.key}>
                          <span className="small">{channelLabel(c.key)}</span>
                          <span className="report-bar" aria-hidden="true">
                            <span
                              style={{ width: `${(c.visits / report.channels.online) * 100}%` }}
                            />
                          </span>
                          <span className="small">
                            {fill(t.reports.channelVisits, { n: String(c.visits) })}
                            {c.newClients > 0 ? (
                              <span className="muted">
                                {' '}
                                · {fill(t.reports.channelNew, { n: String(c.newClients) })}
                              </span>
                            ) : null}
                          </span>
                        </li>
                      ))}
                    </ol>
                    {report.channels.qrStaff.length > 0 ? (
                      <p className="small" data-testid="report-channels-qr-staff">
                        {t.reports.channelQrStaff}:{' '}
                        {report.channels.qrStaff
                          .map(
                            (s) =>
                              `${s.name} — ${fill(t.reports.channelVisits, { n: String(s.visits) })}`,
                          )
                          .join(', ')}
                      </p>
                    ) : null}
                    <p className="small muted">{t.reports.channelsHint}</p>
                  </section>
                ) : null}

                {report.busyHours.length > 0 ? (
                  <section className="section" data-testid="report-busy-hours">
                    <h2>{t.reports.busyHours}</h2>
                    <div className="report-table-wrap">
                      <table className="report-heat">
                        <thead>
                          <tr>
                            <td />
                            {busyRange.map((h) => (
                              <th key={h} scope="col">
                                {hourText(h)}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {weekDays(tz).map((weekday) => (
                            <tr key={weekday}>
                              <th scope="row">{weekdayName(weekday, tag)}</th>
                              {busyRange.map((h) => {
                                const n = busyCell(weekday, h);
                                return (
                                  <td
                                    key={h}
                                    title={
                                      n
                                        ? `${weekdayName(weekday, tag)} ${clock(`${String(h).padStart(2, '0')}:00`)} · ${fill(t.reports.dayVisits, { n: String(n) })}`
                                        : undefined
                                    }
                                    style={
                                      n
                                        ? {
                                            background: `rgba(17, 17, 17, ${0.12 + 0.88 * (n / maxBusy)})`,
                                            color: n / maxBusy > 0.5 ? '#fff' : 'var(--ink)',
                                          }
                                        : undefined
                                    }
                                  >
                                    {n || ''}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <p className="small muted">{t.reports.busyHoursHint}</p>
                  </section>
                ) : null}

                <section className="section">
                  <h2>{report.granularity === 'month' ? t.reports.byMonth : t.reports.byDay}</h2>
                  <ol className="report-days">
                    {report.series.map((d) => (
                      <li key={d.key}>
                        <span className="small">{pointLabel(d.key, false)}</span>
                        <span className="report-bar" aria-hidden="true">
                          <span style={{ width: `${(d.revenueGrosze / maxDay) * 100}%` }} />
                        </span>
                        <span className="small">
                          {d.revenueGrosze ? money(d.revenueGrosze) : '—'}
                          <span className="muted">
                            {' '}
                            · {fill(t.reports.dayVisits, { n: String(d.completed) })}
                          </span>
                        </span>
                      </li>
                    ))}
                  </ol>
                </section>
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}
