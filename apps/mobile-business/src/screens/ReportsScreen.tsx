import { clockText, plainLocale } from '../american';
import { listGap } from '../listGap';
import { renderFormScroll } from '../FormScrollView';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { BackHandler, RefreshControl, FlatList, Text, View } from 'react-native';
import type { BusinessApi, Locale, SalonReport, StaffList } from '../api';
import { AnalysisScreen } from './AnalysisScreen';
import { ReportRows, ReportList, ShowAllLabel } from './ReportList';
import { reportDates, reportLabels, reportDate } from './reportLabels';
import { ReportTeam } from './ReportTeam';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { pluralForm } from '../plural';
import {
  change,
  dayBars,
  onlineShare,
  peakHours,
  REPORT_PERIODS,
  reportCommissionApi,
  reportGranularity,
  reportMoney,
  reportPointInRange,
  reportRange,
  shortDay,
  starsText,
  weekdayLong,
  type ReportPeriod,
} from '../reports';
import { withNetworkTimeout } from './HistoryScreen';
import { shareCsv } from '../share';
import { signed } from '../tillClose';
import { Button, Card, colors, ErrorText, Heading, LoadingCards, Pressable } from '../ui';
import { MyStatementSection } from './MyStatementSection';
import type { RangeSide } from '../reportCalendar';
import { ReportPeriodForm } from './ReportPeriodForm';
import { ReportPeriodSheet } from './ReportPeriodSheet';
import { ReportOverview, ReportLink, reportTitles, type ReportPage } from './ReportOverview';
import { ClientScreen } from './ClientScreen';
import { CommissionsSection } from './CommissionsSection';
import { csvTools } from './csvTools';
import { ClientsScreen } from './ClientsScreen';
import { counterSaleWords } from './counterSaleWords';
import { salesTaxWords } from './salesTaxWords';
import type { NewVisitPreset } from '../waitlist';
import type { SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

/**
 * "Raporty" (task 15): revenue, visits, clients, specialists and services for a period — the
 * same report as in the cabinet. A specialist gets only their own visits (the server decides).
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

const NOTICE_LABELS = {
  twoHours: 'noticeTwoHours',
  day: 'noticeDay',
  threeDays: 'noticeThreeDays',
  later: 'noticeLater',
} as const;

// Only require data used on the current page. Older reports may omit newer sections.
function hasReportData(report: SalonReport, page: ReportPage | null) {
  const { totals, products, stocktakes, deliveries, servicesRanking, ratings } = report;
  switch (page) {
    case 'services':
      return (
        [
          report.weekdays,
          report.busyHours,
          report.days,
          report.unbookedServices,
          report.occupancy?.staff,
        ].every(Array.isArray) &&
        report.days.every((day) => reportPointInRange(day?.date, report.from, report.to, false)) &&
        Number.isFinite(report.discounts?.totalGrosze) &&
        (!report.discounts.totalGrosze || Array.isArray(report.discounts.kinds)) &&
        (!servicesRanking ||
          [servicesRanking.best, servicesRanking.worst, servicesRanking.unsold].every(
            Array.isArray,
          )) &&
        (!totals.visits ||
          (Array.isArray(report.services) &&
            Array.isArray(report.categories) &&
            Number.isFinite(totals.averageTicketGrosze)))
      );
    case 'team':
      return Array.isArray(report.tips?.staff) && (!report.series || Array.isArray(report.payouts));
    case 'products':
      return (
        Array.isArray(report.idleProducts?.items) &&
        ((!products.quantity && !products.totalGrosze) ||
          (Array.isArray(products.items) && Array.isArray(products.suppliers)))
      );
    case 'stock':
      return (
        Number.isFinite(report.writeOffs?.quantity) &&
        (!deliveries.quantity ||
          (Array.isArray(deliveries.items) && Array.isArray(deliveries.suppliers))) &&
        (!(stocktakes.extraQuantity || stocktakes.missingQuantity) ||
          Array.isArray(stocktakes.items))
      );
    case 'payments':
      return (
        Array.isArray(report.payments) &&
        Array.isArray(report.tillCloses?.days) &&
        (!report.counterSales || Array.isArray(report.counterSales.payments)) &&
        !!report.giftVouchers
      );
    case 'clients':
      return (
        Array.isArray(report.topClients) &&
        !!report.rebooking &&
        !!report.newcomers &&
        !!report.returnInterval &&
        (report.scope === 'own' || !!report.marketing) &&
        !!report.cancelNotice &&
        (!report.cancelNotice.cancelled || Array.isArray(report.cancelNotice.buckets)) &&
        !!report.leadTime &&
        (!report.leadTime.visits || Array.isArray(report.leadTime.buckets)) &&
        !!report.channels &&
        (!report.channels.online || Array.isArray(report.channels.qrStaff)) &&
        (ratings?.average == null ||
          (Array.isArray(ratings.stars) && Array.isArray(ratings.services)))
      );
    default:
      return true;
  }
}

export function ReportsScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  today: string;
  /** Task 217: a top client's card opens with the salon's time zone. */
  timeZone: string;
  /** The salon's specialists: the ones without visits in the period have an analysis too. */
  team?: StaffList;
  onBack: () => void;
  /** N11: "Powtórz" on the photos of a client. */
  onBookAgain?: (preset: NewVisitPreset) => void;
  /** Task 358: a day of "Dzień po dniu" opens in the calendar. */
  onOpenDay?: (date: string) => void;
}) {
  const { api, t, salon, today, onBack, locale, onOpenDay } = props;
  const r = t.reports;
  const [period, setPeriod] = useState<ReportPeriod>('thisMonth');
  const [result, setResult] = useState<{ report: SalonReport; role: SalonChoice['role'] } | null>(
    null,
  );
  const report = result?.role === salon.role ? result.report : null;
  const [loadError, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [clientId, setClientId] = useState<string | null>(null);
  // Task 249: "Pokaż nowych klientów" opens the client list with the new clients.
  const [newcomersOpen, setNewcomersOpen] = useState(false);
  // Task 263: "Pokaż, komu pora wrócić" opens the client list with "Pora wrócić" on.
  const [overdueOpen, setOverdueOpen] = useState(false);
  // Task 265: "Pokaż, kto nie przyszedł" opens the client list with "Nie przyszli" on.
  const [noShowsOpen, setNoShowsOpen] = useState(false);
  // Task 271: "Pokaż, kto był tylko raz" opens the client list with "Byli tylko raz" on.
  const [onceOpen, setOnceOpen] = useState(false);
  const [person, setPerson] = useState<{ id: string; name: string } | null>(null);
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvInfo, setCsvInfo] = useState<{ kind: CsvKind; message: string } | null>(null);
  const [customRange, setCustomRange] = useState(() => reportRange('thisMonth', today));
  /** The calendar or the years, opened from one of the two dates or from «Год». */
  const [periodSheet, setPeriodSheet] = useState<RangeSide | 'year' | null>(null);
  const [page, setPage] = useState<ReportPage | null>(null);
  const labels = reportLabels[locale];
  const titles = reportTitles(r, locale);
  const openReportDay = useCallback((day: string) => {
    setCustomRange({ from: day, to: day });
    setPeriod('custom');
  }, []);
  const range = period === 'custom' ? customRange : reportRange(period, today);
  // Every choice of the sheet, a year too, is shown as «Период» with its two dates.
  const anyPeriod = period !== 'today' && period !== 'thisMonth';
  const granularity = reportGranularity(period, range.from, range.to);

  const { orgId, locationId, role } = salon;
  const reportRead = useRef<AbortController | null>(null);
  const csvLifetime = useRef<AbortController | null>(null);
  const csvPending = useRef<AbortSignal | null>(null);

  const load = useCallback(
    async (afterSave = false) => {
      if (reportRead.current) {
        // A commission save invalidates even a refresh that started before the write.
        if (!afterSave) return;
        reportRead.current.abort();
      }
      const controller = new AbortController();
      reportRead.current = controller;
      setError('');
      setLoading(true);
      try {
        const next = await withNetworkTimeout(
          api.report(orgId, locationId, range.from, range.to, controller.signal, granularity),
          controller.signal,
        );
        if (controller.signal.aborted) return;
        if (
          next?.from !== range.from ||
          next.to !== range.to ||
          (next.scope !== 'own' && next.scope !== 'location') ||
          !next.location?.currency ||
          !Array.isArray(next.staff) ||
          (next.payouts != null && !Array.isArray(next.payouts)) ||
          (next.series !== undefined &&
            (!Array.isArray(next.series) ||
              next.series.some(
                (point) =>
                  !Number.isFinite(point?.revenueGrosze) ||
                  !reportPointInRange(
                    point.key,
                    range.from,
                    range.to,
                    next.granularity === 'month',
                  ),
              ))) ||
          ![
            next.totals?.visits,
            next.totals?.paid,
            next.totals?.revenueGrosze,
            next.products?.totalGrosze,
            next.stocktakes?.extraQuantity,
            next.stocktakes?.missingQuantity,
            next.deliveries?.quantity,
          ].every(Number.isFinite)
        ) {
          setResult(null);
          setError(t.error.generic);
          return;
        }
        if (role === 'staff' && next.scope !== 'own') {
          // A specialist can also have explicit access to salon-wide reports.
          const { me } = await withNetworkTimeout(api.permissions(orgId), controller.signal);
          if (controller.signal.aborted) return;
          if (!me.permissions.viewReports) {
            setResult(null);
            setError(t.error.generic);
            return;
          }
        }
        setResult({ report: next, role });
      } catch (e) {
        if (!controller.signal.aborted) setError(errorText(e, t) || t.error.network);
      } finally {
        if (reportRead.current === controller) {
          reportRead.current = null;
          setLoading(false);
        }
      }
    },
    [api, orgId, locationId, range.from, range.to, granularity, role, t],
  );

  const reload = useCallback(() => void load(), [load]);
  const reloadAfterSave = useCallback(() => void load(true), [load]);

  const commissionApi = useMemo(() => reportCommissionApi(api, today), [api, today]);

  useEffect(() => {
    setResult(null);
    reload();
    return () => {
      reportRead.current?.abort();
      reportRead.current = null;
    };
  }, [reload, role, locale]);

  const hidden = !!clientId || newcomersOpen || overdueOpen || noShowsOpen || onceOpen || !!person;
  useEffect(() => {
    csvLifetime.current = new AbortController();
    setCsvBusy(false);
    setCsvInfo(null);
    return () => csvLifetime.current?.abort();
  }, [reload, locale, hidden, page]);

  // Task 220: the accountant's CSV of the period — saved in a browser, shared on a phone.
  // Task 238: "till" — the till's cash journal (owners and managers).
  // Task 393: "payout" — commission, tips and the total by specialist (owners and managers).
  // Task 423: "products" — every product sold at the visits of the period (same as the report).
  // Task 455: "stock-history" — every change of the stock in the period (owners and managers).
  const downloadCsv = useCallback(
    async (kind: CsvKind = 'visits') => {
      const signal = csvLifetime.current!.signal;
      if (signal.aborted || csvPending.current === signal) return;
      csvPending.current = signal;
      setCsvBusy(true);
      setCsvInfo(null);
      try {
        const file = await withNetworkTimeout(
          (kind === 'till'
            ? api.tillCsv
            : kind === 'payout'
              ? api.payoutCsv
              : kind === 'products'
                ? api.productsCsv
                : kind === 'stock-history'
                  ? api.stockHistoryCsv
                  : api.visitsCsv
          ).call(api, salon.orgId, salon.locationId, range.from, range.to, locale),
          signal,
        );
        if (signal.aborted) return;
        const result = await shareCsv(file, csvTools());
        if (!signal.aborted && result === 'failed') setCsvInfo({ kind, message: r.csvFailed });
      } catch (e) {
        if (!signal.aborted) setCsvInfo({ kind, message: errorText(e, t) || t.error.network });
      } finally {
        if (csvPending.current === signal) csvPending.current = null;
        if (!signal.aborted) setCsvBusy(false);
      }
    },
    [api, salon.orgId, salon.locationId, range.from, range.to, locale, r.csvFailed, t],
  );

  const back = useCallback(() => {
    if (page) setPage(null);
    else onBack();
  }, [page, onBack]);
  useEffect(() => {
    if (hidden) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      back();
      return true;
    });
    return () => sub.remove();
  }, [back, hidden]);

  const currency = report?.location.currency ?? salon.currency;
  const money = useMemo(() => {
    const format = reportMoney(currency, locale);
    // Let enlarged amounts wrap between digit groups and before the currency.
    return (grosze: number) => format(grosze).replace(/[\u00a0\u202f]/g, ' ');
  }, [currency, locale]);
  const current = report?.from === range.from && report.to === range.to ? report : null;
  const incomplete = useMemo(() => current && !hasReportData(current, page), [current, page]);
  const shown = incomplete ? null : current;
  const error = loadError || (incomplete && !loading ? t.error.generic : '');
  const totals = shown?.totals;

  const previous = shown?.previous;
  const comparison = previous && (
    <Text style={styles.small}>
      {fill(r.compared, {
        from: reportDate(previous.from, locale),
        to: reportDate(previous.to, locale),
      })}
    </Text>
  );
  const hasProducts = !!shown && (shown.products.quantity > 0 || shown.products.totalGrosze !== 0);
  const stat = (label: string, value: string, sub?: string, trend?: string | null) => (
    <View style={[styles.stat, page === 'stock' && styles.stockStat]} key={label}>
      <Text style={styles.muted}>{label}</Text>
      <Text style={styles.value}>
        {value}
        {trend ? (
          <Text style={[styles.trend, trend.startsWith('+') && styles.trendUp]}> {trend}</Text>
        ) : null}
      </Text>
      {sub ? <Text style={styles.small}>{sub}</Text> : null}
    </View>
  );

  const sections = useMemo(() => {
    const items: ReportSection[] = [];
    if (!shown || !totals || !page) return items;
    if (page === 'services') {
      /** Task 141: minutes as hours, "12,5". */
      const hourFormat = new Intl.NumberFormat(plainLocale(locale), { maximumFractionDigits: 1 });
      const hours = (minutes: number) => hourFormat.format(minutes / 60);
      const maxWeekday = Math.max(1, ...shown.weekdays.map((d) => d.completed));
      if (shown.unbookedServices.length > 0) {
        items.push({
          key: 'unbooked',
          render: () => (
            <View style={{ gap: 8 }} testID="report-unbooked">
              <Text style={styles.section}>{r.unbooked}</Text>
              <ReportList
                data={shown.unbookedServices}
                windowSize={5}
                ItemSeparatorComponent={UnbookedSeparator}
                keyExtractor={(row) => row.id}
                renderItem={({ item: s }) => (
                  <View>
                    <View style={styles.cardTop}>
                      <Text style={styles.name}>{s.name}</Text>
                      <Text style={styles.name}>{money(s.priceGrosze)}</Text>
                    </View>
                    {s.categoryName ? <Text style={styles.muted}>{s.categoryName}</Text> : null}
                  </View>
                )}
              />
              <ReportHint text={labels.unbookedHint} />
            </View>
          ),
        });
      }
      if (shown.discounts.totalGrosze > 0) {
        items.push({
          key: 'discounts',
          render: () => (
            // Task 304: what the salon gave away — coupons, tier discounts and happy hours.
            <View style={{ gap: 6 }} testID="report-discounts">
              <Text style={styles.section}>
                {fill(r.discountKinds, { amount: money(shown.discounts.totalGrosze) })}
              </Text>
              {shown.discounts.kinds
                .filter((k) => k.visits > 0)
                .map((k) => (
                  <View key={k.key} style={styles.cardTop}>
                    <Text style={styles.name}>{r[DISCOUNT_LABELS[k.key]]}</Text>
                    <Text style={styles.muted}>
                      {fill(r.discountRow, { amount: money(k.grosze), n: String(k.visits) })}
                    </Text>
                  </View>
                ))}
              <ReportHint text={labels.discountHint} />
            </View>
          ),
        });
      }
      if (shown.occupancy.staff.length > 0) {
        items.push({
          key: 'occupancy',
          render: () => (
            <View style={{ gap: 6 }} testID="report-occupancy">
              <Text style={styles.section}>
                {fill(r.occupancy, { n: String(shown.occupancy.percent) })}
              </Text>
              <ReportRows rows={shown.occupancy.staff}>
                {(s) => (
                  <View key={s.id} style={{ gap: 2 }}>
                    <View style={styles.weekday}>
                      <Text style={styles.weekdayName}>{s.displayName}</Text>
                      <View
                        style={styles.bar}
                        accessibilityRole="progressbar"
                        accessibilityLabel={s.displayName}
                        accessibilityValue={{ min: 0, max: 100, now: s.percent }}
                      >
                        <View style={[styles.barFill, { width: `${Math.min(100, s.percent)}%` }]} />
                      </View>
                      <Text style={styles.small}>{s.percent}%</Text>
                    </View>
                    <Text style={styles.small}>
                      {fill(r.occupancyHours, {
                        booked: hours(s.bookedMinutes),
                        work: hours(s.workMinutes),
                      })}
                      {s.revenuePerHourGrosze !== null
                        ? ` · ${fill(r.occupancyPerHour, { money: money(s.revenuePerHourGrosze) })}`
                        : ''}
                    </Text>
                  </View>
                )}
              </ReportRows>
              {shown.occupancy.revenuePerHourGrosze !== null ? (
                <Text style={styles.name} testID="report-occupancy-per-hour">
                  {fill(r.occupancyPerHour, {
                    money: money(shown.occupancy.revenuePerHourGrosze),
                  })}
                </Text>
              ) : null}
              <ReportHint text={labels.occupancyHint} />
            </View>
          ),
        });
      }
      if (shown.busyHours.length > 0) {
        items.push({
          key: 'busy-hours',
          render: () => (
            <View style={{ gap: 6 }} testID="report-busy-hours">
              <Text style={styles.section}>{r.busyHours}</Text>
              {peakHours(shown.busyHours).map((c) => (
                <View key={`${c.weekday}-${c.hour}`} style={styles.cardTop}>
                  <Text style={styles.name}>
                    {weekdayLong(c.weekday, locale)},{' '}
                    {clockText(String(c.hour).padStart(2, '0') + ':00')}
                  </Text>
                  <Text style={styles.muted}>{fill(r.weekdayVisits, { n: String(c.visits) })}</Text>
                </View>
              ))}
              <ReportHint text={labels.busyHoursHint} />
            </View>
          ),
        });
      }
      if (totals.visits > 0 && shown.weekdays.length > 0) {
        items.push({
          key: 'weekdays',
          render: () => (
            <View style={{ gap: 6 }}>
              <Text style={styles.section}>{r.byWeekday}</Text>
              <ReportRows rows={shown.weekdays}>
                {(d) => (
                  <View key={d.weekday} style={styles.weekday}>
                    <Text style={styles.weekdayName}>{weekdayLong(d.weekday, locale)}</Text>
                    <View style={styles.bar}>
                      <View
                        style={[styles.barFill, { width: `${(d.completed / maxWeekday) * 100}%` }]}
                      />
                    </View>
                    <Text style={styles.small}>
                      {fill(r.weekdayVisits, { n: String(d.completed) })}
                    </Text>
                  </View>
                )}
              </ReportRows>
            </View>
          ),
        });
      }
      const days = dayBars(shown.days);
      if (days.length > 0) {
        items.push({
          key: 'days',
          render: () => (
            <View style={{ gap: 6 }} testID="report-days">
              <Text style={styles.section}>{r.byDay}</Text>
              <ReportList
                data={days}
                windowSize={5}
                ItemSeparatorComponent={ReportSeparator}
                keyExtractor={(row) => row.date}
                renderItem={({ item: d }) => (
                  <Pressable
                    style={styles.dayRow}
                    role="button"
                    disabled={!onOpenDay}
                    onPress={() => onOpenDay?.(d.date)}
                    accessibilityLabel={`${shortDay(d.date, locale)} · ${
                      d.revenueGrosze ? money(d.revenueGrosze) : '—'
                    } · ${fill(r.weekdayVisits, { n: String(d.completed) })}`}
                    accessibilityHint={r.byDayOpen}
                  >
                    <Text style={[styles.dayName, d.best && styles.bestDay]}>
                      {reportDate(d.date, locale)}
                    </Text>
                    <View style={styles.bar}>
                      <View style={[styles.barFill, { width: `${d.share * 100}%` }]} />
                    </View>
                    <Text style={[styles.dayValue, d.best && styles.bestDay]}>
                      {d.revenueGrosze ? money(d.revenueGrosze) : '—'}
                    </Text>
                    <Text style={styles.dayVisits}>{d.completed || ''}</Text>
                  </Pressable>
                )}
              />
              <ReportHint text={labels.byDayHint} />
            </View>
          ),
        });
      }
    }
    if (page === 'team') {
      if (shown.tips.totalGrosze !== 0 || shown.tips.staff.length > 0) {
        items.push({
          key: 'tips',
          render: () => (
            <View style={{ gap: 6 }} testID="report-tips">
              <Text style={styles.section}>
                {fill(r.tips, { amount: money(shown.tips.totalGrosze) })}
              </Text>
              <ReportRows rows={shown.tips.staff}>
                {(row) => (
                  <View key={row.id} style={styles.cardTop}>
                    <Text style={styles.name}>{row.displayName}</Text>
                    <Text style={styles.muted}>
                      {fill(r.tipsRow, { amount: money(row.tipsGrosze), n: String(row.visits) })}
                    </Text>
                  </View>
                )}
              </ReportRows>
              <ReportHint text={labels.tipsHint} />
            </View>
          ),
        });
      }
    }
    if (page === 'products') {
      if (hasProducts) {
        items.push({
          key: 'products',
          render: () => (
            // Task 396: products sold at the visits — not part of the visit revenue.
            <View style={{ gap: 6 }} testID="report-products">
              <Text style={styles.section}>
                {fill(r.products, { amount: money(shown.products.totalGrosze) })}
              </Text>
              <ReportRows rows={shown.products.items}>
                {(item) => (
                  <View key={item.name} style={styles.cardTop}>
                    <Text style={styles.name}>{item.name}</Text>
                    <Text style={styles.muted}>
                      {fill(r.productsRow, {
                        n: String(item.quantity),
                        amount: money(item.totalGrosze),
                      })}
                      {item.marginGrosze === null
                        ? ''
                        : ` · ${fill(r.marginItem, { amount: money(item.marginGrosze) })}`}
                    </Text>
                  </View>
                )}
              </ReportRows>
              {shown.products.suppliers.some((x) => x.supplier !== null) ? (
                // Task 472: the same sales by supplier — whose products sell.
                <View style={{ gap: 6 }} testID="report-products-suppliers">
                  <Text style={styles.name}>{r.deliveriesBySupplier}</Text>
                  <ReportRows rows={shown.products.suppliers}>
                    {(group) => (
                      <View key={group.supplier ?? ''} style={styles.cardTop}>
                        <Text style={styles.name}>{group.supplier ?? r.deliveriesNoSupplier}</Text>
                        <Text style={styles.muted}>
                          {fill(r.productsRow, {
                            n: String(group.quantity),
                            amount: money(group.totalGrosze),
                          })}
                          {group.marginGrosze === null
                            ? ''
                            : ` · ${fill(r.marginItem, { amount: money(group.marginGrosze) })}`}
                        </Text>
                      </View>
                    )}
                  </ReportRows>
                </View>
              ) : null}
              {shown.products.margin ? (
                // Task 449: "Marża" — only pieces sold with a purchase price.
                <Text style={styles.name} testID="report-products-margin">
                  {fill(shown.products.margin.withoutVat ? r.marginNet : r.margin, {
                    amount: money(shown.products.margin.marginGrosze),
                    n: String(shown.products.margin.quantity),
                    sales: money(shown.products.margin.salesGrosze),
                    cost: money(shown.products.margin.costGrosze),
                  })}
                </Text>
              ) : null}
              <ReportHint text={labels.productsHint} />
            </View>
          ),
        });
      }
      if (shown.idleProducts.items.length > 0) {
        items.push({
          key: 'idle-products',
          render: () => (
            // Task 460: counted products on the shelf that no visit of the period sold.
            <View style={{ gap: 6 }} testID="report-idle-products">
              <Text style={styles.section}>
                {fill(r.idleProducts, {
                  n: String(shown.idleProducts.quantity),
                  amount: money(shown.idleProducts.valueGrosze),
                })}
              </Text>
              <ReportRows rows={shown.idleProducts.items}>
                {(item) => (
                  <View key={item.name} style={styles.cardTop}>
                    <Text style={styles.name}>{item.name}</Text>
                    <Text style={styles.muted}>
                      {fill(r.idleProductsItem, {
                        n: String(item.stock),
                        amount: money(item.valueGrosze),
                      })}
                      {' · '}
                      {item.lastSoldOn
                        ? fill(r.idleProductsLast, { day: reportDate(item.lastSoldOn, locale) })
                        : r.idleProductsNever}
                    </Text>
                  </View>
                )}
              </ReportRows>
              <ReportHint text={labels.idleProductsHint} />
            </View>
          ),
        });
      }
    }
    if (page === 'stock') {
      if (shown.stocktakes.missingQuantity + shown.stocktakes.extraQuantity > 0) {
        items.push({
          key: 'stocktakes',
          render: () => (
            // Task 459: what the stocktakes found missing or extra — at today's prices.
            <View style={{ gap: 6 }} testID="report-stocktakes">
              <Text style={styles.section}>{labels.inventory}</Text>
              <ReportRows rows={shown.stocktakes.items}>
                {(item, index) => (
                  <View
                    key={item.name}
                    style={[styles.cardTop, styles.inventory, index > 0 && styles.tableDivider]}
                  >
                    <Text style={styles.name}>{item.name}</Text>
                    <Text style={styles.muted}>
                      {[
                        item.missing > 0
                          ? '−' +
                            fill(r.productsRow, {
                              n: String(item.missing),
                              amount: money(item.missingGrosze),
                            })
                          : '',
                        item.extra > 0
                          ? '+' +
                            fill(r.productsRow, {
                              n: String(item.extra),
                              amount: money(item.extraGrosze),
                            })
                          : '',
                      ]
                        .filter(Boolean)
                        .join(', ')}
                    </Text>
                  </View>
                )}
              </ReportRows>
              <ReportHint text={labels.stocktakesHint} />
            </View>
          ),
        });
      }
      if (shown.deliveries.quantity > 0) {
        items.push({
          key: 'deliveries',
          render: () => (
            // Task 453: pieces that arrived from suppliers — at today's purchase prices.
            <View style={{ gap: 6 }} testID="report-deliveries">
              <Deliveries
                title={labels.deliveries}
                value={fill(r.deliveriesPieces, { n: String(shown.deliveries.quantity) })}
              >
                <ReportRows rows={shown.deliveries.items}>
                  {(item) => (
                    <View key={item.name} style={styles.cardTop}>
                      <Text style={styles.name}>{item.name}</Text>
                      <Text style={styles.muted}>
                        {item.costGrosze === null
                          ? fill(r.deliveriesPieces, { n: String(item.quantity) })
                          : fill(r.deliveriesRow, {
                              n: String(item.quantity),
                              amount: money(item.costGrosze),
                            })}
                      </Text>
                    </View>
                  )}
                </ReportRows>
                {shown.deliveries.costGrosze !== null ? (
                  <Text style={styles.name} testID="report-deliveries-cost">
                    {fill(r.deliveriesCost, { amount: money(shown.deliveries.costGrosze) })}
                  </Text>
                ) : null}
                {shown.deliveries.suppliers.some((x) => x.supplier !== null) ? (
                  // Task 468: the same pieces by supplier — how much came from whom.
                  <View style={{ gap: 6 }} testID="report-deliveries-suppliers">
                    <Text style={styles.name}>{r.deliveriesBySupplier}</Text>
                    <ReportRows rows={shown.deliveries.suppliers}>
                      {(group) => (
                        <View key={group.supplier ?? ''} style={styles.cardTop}>
                          <Text style={styles.name}>
                            {group.supplier ?? r.deliveriesNoSupplier}
                          </Text>
                          <Text style={styles.muted}>
                            {group.costGrosze === null
                              ? fill(r.deliveriesPieces, { n: String(group.quantity) })
                              : fill(r.deliveriesRow, {
                                  n: String(group.quantity),
                                  amount: money(group.costGrosze),
                                })}
                          </Text>
                        </View>
                      )}
                    </ReportRows>
                  </View>
                ) : null}
                <ReportHint text={labels.deliveriesHint} />
              </Deliveries>
            </View>
          ),
        });
      }
      if (shown.writeOffs.quantity > 0) {
        items.push({
          key: 'write-offs',
          render: () => (
            // Task 447: pieces used in the salon, damaged or lost — at today's prices.
            <View style={{ gap: 6 }} testID="report-write-offs">
              <Text style={styles.section}>
                {fill(r.writeOffs, {
                  amount: money(shown.writeOffs.valueGrosze),
                  n: String(shown.writeOffs.quantity),
                })}
              </Text>
              <ReportRows rows={shown.writeOffs.items}>
                {(item) => (
                  <View key={item.name} style={styles.cardTop}>
                    <Text style={styles.name}>{item.name}</Text>
                    <Text style={styles.muted}>
                      {fill(r.productsRow, {
                        n: String(item.quantity),
                        amount: money(item.valueGrosze),
                      })}
                    </Text>
                  </View>
                )}
              </ReportRows>
              <ReportHint text={labels.writeOffsHint} />
            </View>
          ),
        });
      }
    }
    if (page === 'clients') {
      const channelLabel = (key: string): string => {
        const label = CHANNEL_LABELS[key];
        return label ? r[label] : key;
      };
      const ratings = shown.ratings;
      const maxStars = Math.max(1, ...(ratings?.stars ?? [1]));
      if (shown.topClients.length > 0) {
        items.push({
          key: 'top-clients',
          render: () => (
            <View style={{ gap: 8 }} testID="report-top-clients">
              <Text style={styles.section}>{r.topClients}</Text>
              <ReportRows rows={shown.topClients}>
                {(c) => (
                  <Pressable
                    key={c.id}
                    accessibilityRole="button"
                    accessibilityLabel={`${c.name} · ${money(c.revenueGrosze)}`}
                    onPress={() => setClientId(c.id)}
                    style={({ pressed }) => pressed && { opacity: 0.7 }}
                  >
                    <View>
                      <View style={styles.cardTop}>
                        <Text style={styles.name}>{c.name}</Text>
                        <Text style={styles.name}>{money(c.revenueGrosze)}</Text>
                      </View>
                      <Text style={styles.muted}>
                        {fill(r.topClientVisits, { n: String(c.completed) })}
                      </Text>
                    </View>
                  </Pressable>
                )}
              </ReportRows>
              <ReportHint text={labels.topClientsHint} />
            </View>
          ),
        });
      }
      if (shown.rebooking.clients > 0) {
        items.push({
          key: 'rebooking',
          render: () => (
            <View style={{ gap: 6 }} testID="report-rebooking">
              <Text style={styles.section}>
                {fill(r.rebooking, { n: String(shown.rebooking.percent) })}
              </Text>
              <Text style={styles.small}>
                {fill(r.rebookingCount, {
                  rebooked: String(shown.rebooking.rebooked),
                  clients: String(shown.rebooking.clients),
                })}
              </Text>
              {shown.scope !== 'own' ? (
                <ReportRows rows={shown.rebooking.staff}>
                  {(s) => (
                    <View key={s.id} style={styles.weekday}>
                      <Text style={styles.weekdayName}>{s.displayName}</Text>
                      <View
                        style={styles.bar}
                        accessibilityRole="progressbar"
                        accessibilityLabel={s.displayName}
                        accessibilityValue={{ min: 0, max: 100, now: s.percent }}
                      >
                        <View style={[styles.barFill, { width: `${Math.min(100, s.percent)}%` }]} />
                      </View>
                      <Text style={styles.small}>
                        {fill(r.rebookingStaff, {
                          n: String(s.percent),
                          rebooked: String(s.rebooked),
                          clients: String(s.clients),
                        })}
                      </Text>
                    </View>
                  )}
                </ReportRows>
              ) : null}
              <ReportHint text={labels.rebookingHint} />
            </View>
          ),
        });
      }
      if (shown.newcomers.clients > 0) {
        items.push({
          key: 'newcomers',
          render: () => (
            <View style={{ gap: 6 }} testID="report-newcomers">
              <Text style={styles.section}>
                {fill(r.newcomers, { n: String(shown.newcomers.percent) })}
              </Text>
              <View
                style={styles.bar}
                accessibilityRole="progressbar"
                accessibilityLabel={fill(r.newcomers, { n: String(shown.newcomers.percent) })}
                accessibilityValue={{ min: 0, max: 100, now: shown.newcomers.percent }}
              >
                <View
                  style={[styles.barFill, { width: `${Math.min(100, shown.newcomers.percent)}%` }]}
                />
              </View>
              <Text style={styles.small}>
                {fill(r.newcomersCount, {
                  returned: String(shown.newcomers.returned),
                  booked: String(shown.newcomers.booked),
                  clients: String(shown.newcomers.clients),
                })}
              </Text>
              {shown.scope !== 'own' && shown.newcomers.staff.length > 1 ? (
                <ReportRows rows={shown.newcomers.staff}>
                  {(s) => (
                    <Text key={s.id} style={styles.small}>
                      {s.displayName}:{' '}
                      {fill(r.newcomersCount, {
                        returned: String(s.returned),
                        booked: String(s.booked),
                        clients: String(s.clients),
                      })}
                    </Text>
                  )}
                </ReportRows>
              ) : null}
              {shown.scope !== 'own' ? (
                <Button
                  kind="link"
                  label={r.newcomersList}
                  onPress={() => setNewcomersOpen(true)}
                />
              ) : null}
              <ReportHint text={labels.newcomersHint} />
            </View>
          ),
        });
      }
      if (shown.returnInterval.intervals > 0) {
        items.push({
          key: 'return-interval',
          render: () => (
            <View style={{ gap: 6 }} testID="report-return-interval">
              <Text style={styles.section}>{r.returnInterval}</Text>
              <Text style={styles.small}>
                {fill(r.returnIntervalCount, {
                  median: String(shown.returnInterval.medianDays),
                  average: String(shown.returnInterval.averageDays),
                  n: String(shown.returnInterval.intervals),
                })}
              </Text>
              {shown.scope !== 'own' && shown.returnInterval.staff.length > 1 ? (
                <ReportRows rows={shown.returnInterval.staff}>
                  {(s) => (
                    <Text key={s.id} style={styles.small}>
                      {s.displayName}:{' '}
                      {fill(r.returnIntervalCount, {
                        median: String(s.medianDays),
                        average: String(s.averageDays),
                        n: String(s.intervals),
                      })}
                    </Text>
                  )}
                </ReportRows>
              ) : null}
              <ReportHint text={r.returnIntervalHint} />
            </View>
          ),
        });
      }
      if (shown.scope !== 'own' && shown.overdueClients > 0) {
        items.push({
          key: 'overdue',
          render: () => (
            <View style={{ gap: 6 }} testID="report-overdue">
              <Text style={styles.section}>
                ⏰ {fill(r.overdueClients, { n: String(shown.overdueClients) })}
              </Text>
              <Button
                kind="link"
                label={r.overdueClientsList}
                onPress={() => setOverdueOpen(true)}
              />
              <ReportHint text={labels.overdueClientsHint} />
            </View>
          ),
        });
      }
      if (shown.scope !== 'own' && shown.noShowClients > 0) {
        items.push({
          key: 'no-shows',
          render: () => (
            <View style={{ gap: 6 }} testID="report-no-shows">
              <Text style={styles.section}>
                🚫 {fill(r.noShowClients, { n: String(shown.noShowClients) })}
              </Text>
              <Button
                kind="link"
                label={r.noShowClientsList}
                onPress={() => setNoShowsOpen(true)}
              />
              <ReportHint text={labels.noShowClientsHint} />
            </View>
          ),
        });
      }
      if (shown.scope !== 'own' && shown.onceClients > 0) {
        items.push({
          key: 'once',
          render: () => (
            <View style={{ gap: 6 }} testID="report-once">
              <Text style={styles.section}>
                👋 {fill(r.onceClients, { n: String(shown.onceClients) })}
              </Text>
              <Button kind="link" label={r.onceClientsList} onPress={() => setOnceOpen(true)} />
              <ReportHint text={labels.onceClientsHint} />
            </View>
          ),
        });
      }
      if (shown.scope !== 'own' && shown.marketing.clients > 0) {
        items.push({
          key: 'marketing',
          render: () => (
            <View style={{ gap: 6 }} testID="report-marketing">
              <Text style={styles.section}>
                {fill(r.marketing, { n: String(shown.marketing.percent) })}
              </Text>
              <View
                style={styles.bar}
                accessibilityRole="progressbar"
                accessibilityLabel={fill(r.marketing, { n: String(shown.marketing.percent) })}
                accessibilityValue={{ min: 0, max: 100, now: shown.marketing.percent }}
              >
                <View
                  style={[styles.barFill, { width: `${Math.min(100, shown.marketing.percent)}%` }]}
                />
              </View>
              <Text style={styles.small}>
                {fill(r.marketingCount, {
                  consented: String(shown.marketing.consented),
                  clients: String(shown.marketing.clients),
                })}
                {' · '}
                {fill(r.marketingNew, { n: String(shown.marketing.newInPeriod) })}
                {shown.marketing.unsubscribed > 0
                  ? ` · ${fill(r.marketingUnsubscribed, {
                      n: String(shown.marketing.unsubscribed),
                    })}`
                  : null}
              </Text>
              <ReportHint text={labels.marketingHint} />
            </View>
          ),
        });
      }
      if (shown.cancelNotice.cancelled > 0) {
        items.push({
          key: 'cancel-notice',
          render: () => (
            <View style={{ gap: 6 }} testID="report-cancel-notice">
              <Text style={styles.section}>{r.cancelNotice}</Text>
              {shown.cancelNotice.buckets.map((b) => (
                <View key={b.key} style={styles.weekday}>
                  <Text style={styles.weekdayName}>{r[NOTICE_LABELS[b.key]]}</Text>
                  <View style={styles.bar}>
                    <View
                      style={[
                        styles.barFill,
                        { width: `${(b.cancelled / shown.cancelNotice.cancelled) * 100}%` },
                      ]}
                    />
                  </View>
                  <Text style={styles.small}>
                    {fill(r.noticeCancelled, { n: String(b.cancelled) })}
                  </Text>
                </View>
              ))}
              <ReportHint text={labels.noticeHint} />
            </View>
          ),
        });
      }
      if (shown.leadTime.visits > 0) {
        const median = shown.leadTime.medianDays ?? 0;
        items.push({
          key: 'lead-time',
          render: () => (
            <View style={{ gap: 6 }} testID="report-lead-time">
              <Text style={styles.section}>
                {fill(pluralForm(locale, median) === 'one' ? r.leadTimeOne : r.leadTime, {
                  n: String(median),
                })}
              </Text>
              {shown.leadTime.buckets.map((b) => (
                <View key={b.key} style={styles.weekday}>
                  <Text style={styles.weekdayName}>{r[LEAD_LABELS[b.key]]}</Text>
                  <View style={styles.bar}>
                    <View
                      style={[
                        styles.barFill,
                        { width: `${(b.visits / shown.leadTime.visits) * 100}%` },
                      ]}
                    />
                  </View>
                  <Text style={styles.small}>{fill(r.weekdayVisits, { n: String(b.visits) })}</Text>
                </View>
              ))}
              <ReportHint text={labels.leadHint} />
            </View>
          ),
        });
      }
      if (shown.channels.online > 0) {
        items.push({
          key: 'channels',
          render: () => (
            <View style={{ gap: 6 }} testID="report-channels">
              <Text style={styles.section}>{r.channels}</Text>
              <ReportRows rows={shown.channels.items}>
                {(c) => (
                  <View key={c.key} style={styles.weekday}>
                    <Text style={styles.weekdayName}>{channelLabel(c.key)}</Text>
                    <View style={styles.bar}>
                      <View
                        style={[
                          styles.barFill,
                          { width: `${(c.visits / shown.channels.online) * 100}%` },
                        ]}
                      />
                    </View>
                    <Text style={styles.small}>
                      {fill(r.channelVisits, { n: String(c.visits) })}
                      {c.newClients > 0
                        ? ` · ${fill(r.channelNew, { n: String(c.newClients) })}`
                        : ''}
                    </Text>
                  </View>
                )}
              </ReportRows>
              {shown.channels.qrStaff.length > 0 ? (
                <View testID="report-channels-qr-staff">
                  <Text style={styles.small}>{r.channelQrStaff}: </Text>
                  <ReportRows rows={shown.channels.qrStaff}>
                    {(staff) => (
                      <Text style={{ color: colors.text }} key={staff.name}>
                        {staff.name} — {fill(r.channelVisits, { n: String(staff.visits) })}
                      </Text>
                    )}
                  </ReportRows>
                </View>
              ) : null}
              <ReportHint text={labels.channelsHint} />
            </View>
          ),
        });
      }
      const average = ratings?.average;
      if (ratings && average != null) {
        items.push({
          key: 'ratings',
          render: () => (
            <View style={{ gap: 6 }} testID="report-ratings">
              <Text style={styles.section}>
                {fill(r.ratings, { stars: starsText(average, locale) })}
              </Text>
              <Text style={styles.small}>
                {fill(r.ratingsCount, { n: String(ratings.reviews) })}
              </Text>
              {[5, 4, 3, 2, 1].map((n) => {
                const count = ratings.stars[n - 1] ?? 0;
                return (
                  <View key={n} style={styles.weekday}>
                    <Text style={styles.weekdayName}>{'★'.repeat(n)}</Text>
                    <View
                      style={styles.bar}
                      accessibilityRole="progressbar"
                      accessibilityLabel={`${n} ★`}
                      accessibilityValue={{ min: 0, max: ratings.reviews, now: count }}
                    >
                      <View style={[styles.barFill, { width: `${(count / maxStars) * 100}%` }]} />
                    </View>
                    <Text style={styles.small}>{count}</Text>
                  </View>
                );
              })}
              {shown?.scope !== 'own' ? (
                <ReportRows rows={ratings.staff}>
                  {(s) => (
                    <View key={s.id} style={styles.weekday}>
                      <Text style={[styles.weekdayName, { flexGrow: 1 }]}>{s.displayName}</Text>
                      <Text style={styles.small}>
                        {fill(r.ratingsStaff, {
                          stars: starsText(s.average, locale),
                          n: String(s.reviews),
                        })}
                      </Text>
                    </View>
                  )}
                </ReportRows>
              ) : null}
              {ratings.services.length > 0 ? (
                <Text style={styles.small} accessibilityRole="header">
                  {r.ratingsServices}
                </Text>
              ) : null}
              <ReportList
                data={ratings.services}
                windowSize={5}
                ItemSeparatorComponent={ReportSeparator}
                keyExtractor={(row) => row.id}
                renderItem={({ item: s }) => (
                  <View style={styles.weekday}>
                    <Text style={[styles.weekdayName, { flexGrow: 1 }]}>{s.name}</Text>
                    <Text style={styles.small}>
                      {fill(r.ratingsStaff, {
                        stars: starsText(s.average, locale),
                        n: String(s.reviews),
                      })}
                    </Text>
                  </View>
                )}
              />
              <ReportHint text={labels.ratingsHint} />
            </View>
          ),
        });
      }
    }
    if (page === 'payments') {
      const payments = [...shown.payments] as {
        method: (typeof shown.payments)[number]['method'] | 'bonusy';
        revenueGrosze: number;
        paid: number;
      }[];
      if (shown.bonusPayment) {
        const { method, paid, serviceGrosze, productsGrosze } = shown.bonusPayment;
        payments.push({ method, paid, revenueGrosze: serviceGrosze + productsGrosze });
      }
      if (payments.length > 0) {
        items.push({
          key: 'payments',
          render: () => (
            <View style={{ gap: 6 }} testID="report-payments">
              <Text style={styles.section}>{r.payments}</Text>
              <ReportRows rows={payments}>
                {(p) => (
                  <View key={p.method} style={styles.cardTop}>
                    <Text style={styles.name}>
                      {p.method === 'unknown'
                        ? r.paymentsUnknown
                        : p.method === 'bonusy'
                          ? t.checkout.paidBonus
                          : t.visit.paymentMethods[p.method]}
                    </Text>
                    <Text style={styles.muted}>
                      {fill(r.paymentsRow, { amount: money(p.revenueGrosze), n: String(p.paid) })}
                    </Text>
                  </View>
                )}
              </ReportRows>
            </View>
          ),
        });
      }
      const tax = shown.salesTax;
      if (tax) {
        const words = salesTaxWords[locale];
        items.push({
          key: 'sales-tax',
          render: () => (
            <View style={{ gap: 6 }} testID="report-sales-tax">
              <Text style={styles.section}>
                {words.collected}: {money(tax.totalGrosze)}
              </Text>
              {(
                [
                  [words.services, tax.servicesGrosze],
                  [words.products, tax.productsGrosze],
                ] as const
              ).map(([label, cents]) => (
                <View key={label} style={styles.cardTop}>
                  <Text style={styles.name}>{label}</Text>
                  <Text style={styles.muted}>{money(cents)}</Text>
                </View>
              ))}
            </View>
          ),
        });
      }
      const counter = shown.counterSales;
      if (counter) {
        items.push({
          key: 'counter-sales',
          render: () => (
            <View style={{ gap: 6 }} testID="report-counter-sales">
              <Text style={styles.section}>{counterSaleWords[locale].reportTitle}</Text>
              {counter.payments.map((p) => (
                <View key={p.method} style={styles.cardTop}>
                  <Text style={styles.name}>
                    {p.method === 'voucher' ? t.checkout.voucher : t.visit.paymentMethods[p.method]}
                  </Text>
                  <Text style={styles.muted}>{money(p.amountGrosze)}</Text>
                </View>
              ))}
            </View>
          ),
        });
      }
      if (shown.tillCloses.days.length > 0) {
        items.push({
          key: 'till-closes',
          render: () => (
            // Task 235: the days of the period whose till was counted ("Zamknij kasę", task 232).
            <View style={{ gap: 6 }} testID="report-till-closes">
              <Text style={styles.section}>
                {fill(r.tillCloses, { sum: signed(shown.tillCloses.differenceGrosze, money) })}
              </Text>
              <ReportList
                data={shown.tillCloses.days}
                windowSize={5}
                ItemSeparatorComponent={ReportSeparator}
                keyExtractor={(day) => day.date}
                renderItem={({ item: d }) => (
                  <View style={styles.cardTop}>
                    <Text style={styles.name}>{reportDate(d.date, locale)}</Text>
                    <Text style={styles.muted}>
                      {fill(r.tillClosesRow, {
                        counted: money(d.countedCashGrosze),
                        expected: money(d.expectedCashGrosze),
                        difference: signed(d.differenceGrosze, money),
                      })}
                    </Text>
                    {d.cashInGrosze > 0 || d.cashOutGrosze > 0 ? (
                      // Task 237: cash put in or taken out that day (task 236).
                      <Text style={styles.muted}>
                        {fill(r.tillClosesMoves, {
                          in: money(d.cashInGrosze),
                          out: money(d.cashOutGrosze),
                        })}
                      </Text>
                    ) : null}
                    {d.nonCashGrosze > 0 ? (
                      // Task 553: what that day brought not in cash — to check with the terminal.
                      <Text style={styles.muted}>
                        {fill(r.tillClosesNonCash, { sum: money(d.nonCashGrosze) })}
                      </Text>
                    ) : null}
                  </View>
                )}
              />
              <ReportHint text={r.tillClosesHint} />
            </View>
          ),
        });
      }

      if (
        shown.giftVouchers.sold > 0 ||
        shown.giftVouchers.payments > 0 ||
        shown.giftVouchers.activeBalanceGrosze > 0 ||
        shown.giftVouchers.expired > 0
      ) {
        items.push({
          key: 'gift-vouchers',
          render: () => (
            // Task 493: gift vouchers sold and paid with in the period, what is left today.
            <View style={{ gap: 6 }} testID="report-gift-vouchers">
              <Text style={styles.section}>{r.vouchersTitle}</Text>
              <Text style={styles.name}>
                {fill(r.vouchersSold, {
                  n: String(shown.giftVouchers.sold),
                  amount: money(shown.giftVouchers.soldGrosze),
                })}
              </Text>
              {/* Task 551: how the clients paid for the vouchers sold. */}
              <ReportRows rows={shown.giftVouchers.soldByPayment}>
                {(p) => (
                  <Text key={p.method} style={styles.muted}>
                    {fill(r.vouchersSoldBy, {
                      method:
                        p.method === 'unknown'
                          ? r.paymentsUnknown
                          : t.visit.paymentMethods[p.method],
                      n: String(p.sold),
                      amount: money(p.soldGrosze),
                    })}
                  </Text>
                )}
              </ReportRows>
              <Text style={styles.name}>
                {fill(r.vouchersPaid, {
                  n: String(shown.giftVouchers.payments),
                  amount: money(shown.giftVouchers.paidGrosze),
                })}
              </Text>
              <Text style={styles.name}>
                {fill(r.vouchersLeft, { amount: money(shown.giftVouchers.activeBalanceGrosze) })}
              </Text>
              {shown.giftVouchers.expired > 0 ? (
                // Task 551: what was left on the vouchers whose last day passed in the period.
                <Text style={styles.name} testID="report-vouchers-expired">
                  {fill(r.vouchersExpired, {
                    n: String(shown.giftVouchers.expired),
                    amount: money(shown.giftVouchers.expiredGrosze),
                  })}
                </Text>
              ) : null}
              <ReportHint text={labels.vouchersHint} />
            </View>
          ),
        });
      }
    }
    return items;
  }, [shown, totals, page, t, r, money, locale, onOpenDay, hasProducts, labels]);

  if (onceOpen) {
    return (
      <ClientsScreen
        api={api}
        t={t}
        locale={locale}
        salon={salon}
        timeZone={props.timeZone}
        once
        onBookAgain={props.onBookAgain}
        onBack={() => setOnceOpen(false)}
      />
    );
  }

  if (noShowsOpen) {
    return (
      <ClientsScreen
        api={api}
        t={t}
        locale={locale}
        salon={salon}
        timeZone={props.timeZone}
        noShows
        onBookAgain={props.onBookAgain}
        onBack={() => setNoShowsOpen(false)}
      />
    );
  }

  if (overdueOpen) {
    return (
      <ClientsScreen
        api={api}
        t={t}
        locale={locale}
        salon={salon}
        timeZone={props.timeZone}
        overdue
        onBookAgain={props.onBookAgain}
        onBack={() => setOverdueOpen(false)}
      />
    );
  }

  if (newcomersOpen) {
    return (
      <ClientsScreen
        api={api}
        t={t}
        locale={locale}
        salon={salon}
        timeZone={props.timeZone}
        newcomers
        onBookAgain={props.onBookAgain}
        onBack={() => setNewcomersOpen(false)}
      />
    );
  }

  if (clientId) {
    return (
      <ClientScreen
        api={api}
        t={t}
        locale={locale}
        salon={salon}
        id={clientId}
        timeZone={props.timeZone}
        onBookAgain={props.onBookAgain}
        onBack={() => setClientId(null)}
      />
    );
  }

  if (person) {
    return (
      <AnalysisScreen
        api={api}
        t={t}
        locale={locale}
        salon={salon}
        person={person}
        back={labels.team}
        onBack={() => setPerson(null)}
      />
    );
  }

  const header = (
    <View style={styles.header}>
      <View style={{ alignItems: 'flex-start' }}>
        <Button kind="link" compact label={page ? '‹ ' + r.title : r.back} onPress={back} />
      </View>
      <Heading>{page ? titles[page] : r.title}</Heading>
      {page ? (
        <Text style={styles.muted}>{reportDates(range.from, range.to, locale)}</Text>
      ) : (
        <>
          <View style={styles.row}>
            {REPORT_PERIODS.map((p) => {
              const selected = p === 'custom' ? anyPeriod : p === period && !anyPeriod;
              const expanded = p === 'year' ? periodSheet === 'year' : undefined;
              const label = p === 'thisMonth' ? r.month : r[p];
              return (
                <Pressable
                  key={p}
                  testID={'report-tab-' + p}
                  accessibilityRole="button"
                  accessibilityLabel={label}
                  accessibilityState={{ selected, expanded }}
                  aria-pressed={selected}
                  aria-expanded={expanded}
                  style={[styles.period, selected && styles.selected]}
                  onPress={() => {
                    if (p === 'year') setPeriodSheet('year');
                    else if (p !== 'custom') setPeriod(p);
                    else if (!anyPeriod) {
                      // The same days as before, now with both dates to change.
                      setCustomRange(range);
                      setPeriod('custom');
                    }
                  }}
                >
                  <Text style={[styles.periodText, selected && { color: colors.onAccent }]}>
                    {p === 'custom' ? labels.period : label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {anyPeriod && (
            <ReportPeriodForm
              range={range}
              today={today}
              locale={locale}
              t={t}
              onPress={setPeriodSheet}
            />
          )}
          {periodSheet && (
            <ReportPeriodSheet
              api={api}
              salon={salon}
              timeZone={props.timeZone}
              today={today}
              locale={locale}
              t={t}
              open={periodSheet}
              range={range}
              period={period}
              onRange={(value) => {
                setCustomRange(value);
                setPeriod('custom');
                setPeriodSheet(null);
              }}
              onPreset={(value) => {
                // «year»: this year, always up to today.
                setPeriod(value);
                setPeriodSheet(null);
              }}
              onClose={() => setPeriodSheet(null)}
            />
          )}
          {shown && (
            <ReportOverview
              key={range.from + range.to}
              openDay={openReportDay}
              report={shown}
              r={r}
              locale={locale}
              money={money}
              open={setPage}
            />
          )}
          {totals?.visits === 0 && (
            <Text role="status" style={styles.muted}>
              {r.empty}
            </Text>
          )}
          {!shown && error && role === 'staff' && (
            <ReportLink
              title={labels.team}
              testID="report-open-team"
              onPress={() => setPage('team')}
            />
          )}
        </>
      )}
      {error ? (
        <View style={{ gap: 6 }}>
          <ErrorText>{error}</ErrorText>
          <Button kind="secondary" label={t.day.refresh} onPress={reload} />
        </View>
      ) : (
        !shown && <LoadingCards label={t.loading} />
      )}
      {shown?.scope === 'own' && <Text style={styles.muted}>{r.ownHint}</Text>}
      {page === 'team' && (
        <>
          {shown && (
            <ReportTeam
              report={shown}
              r={r}
              locale={locale}
              money={money}
              team={props.team}
              analysisLabel={t.analysis.ofPerson}
              onAnalysis={setPerson}
            />
          )}
          {shown && (
            <CommissionsSection
              api={commissionApi}
              t={t}
              locale={locale}
              salon={salon}
              report={shown}
              money={money}
              onSaved={reloadAfterSave}
            />
          )}
          <ReportStatement api={api} salon={salon} today={today} locale={locale} t={t} />
        </>
      )}
      {shown && totals && (
        <>
          {page === 'services' && (
            <>
              {shown.servicesRanking && <Rankings report={shown} r={r} money={money} />}
              {totals.visits > 0 && (
                <>
                  <View style={styles.stats}>
                    {stat(
                      r.revenue,
                      money(totals.revenueGrosze),
                      fill(r.paidCount, { n: String(totals.paid) }),
                      previous && change(totals.revenueGrosze, previous.revenueGrosze),
                    )}
                    {stat(
                      r.average,
                      money(totals.averageTicketGrosze),
                      undefined,
                      previous && change(totals.averageTicketGrosze, previous.averageTicketGrosze),
                    )}
                    {stat(
                      r.completed,
                      String(totals.completed),
                      fill(r.upcoming, { n: String(totals.upcoming) }),
                      previous && change(totals.completed, previous.completed),
                    )}
                  </View>
                  {comparison}

                  <ReportHint text={r.note} />
                  <BreakdownTables report={shown} r={r} money={money} />
                </>
              )}
            </>
          )}
          {page === 'clients' && totals.visits > 0 && (
            <>
              <View style={styles.stats}>
                {stat(r.noShow, String(totals.noShow))}
                {stat(
                  r.cancelled,
                  String(totals.cancelledByClient + totals.cancelledBySalon),
                  fill(r.cancelledSplit, {
                    client: String(totals.cancelledByClient),
                    salon: String(totals.cancelledBySalon),
                  }),
                )}
                {stat(
                  r.clients,
                  String(totals.clients),
                  fill(r.newClients, { n: String(totals.newClients) }),
                  previous && change(totals.clients, previous.clients),
                )}
                {stat(
                  r.online,
                  String(totals.online),
                  fill(r.onlineShare, { n: String(onlineShare(totals)) }),
                )}
              </View>
              {comparison}
            </>
          )}
          {page === 'stock' && sections.length > 0 && (
            <View style={styles.stats} testID="report-stock-totals">
              {stat(
                labels.received,
                fill(r.deliveriesPieces, { n: String(shown.deliveries.quantity) }),
              )}
              {stat(
                labels.extra,
                fill(r.deliveriesPieces, { n: String(shown.stocktakes.extraQuantity) }),
                shown.stocktakes.extraGrosze != null
                  ? money(shown.stocktakes.extraGrosze)
                  : undefined,
              )}
              {stat(
                labels.missing,
                fill(r.deliveriesPieces, { n: String(shown.stocktakes.missingQuantity) }),
                shown.stocktakes.missingGrosze != null
                  ? money(shown.stocktakes.missingGrosze)
                  : undefined,
              )}
            </View>
          )}
          {page === 'files' && (
            <>
              {totals.visits > 0 && csvButton('visits', r.csv, labels.csvHint)}
              {hasProducts && csvButton('products', r.productsCsv, labels.productsCsvHint)}
              {shown.scope === 'location' && (
                <>
                  {csvButton('till', r.tillCsv, labels.tillCsvHint)}
                  {csvButton('payout', r.payoutCsv, labels.payoutCsvHint)}
                  {csvButton('stock-history', r.stockHistoryCsv, labels.stockHistoryCsvHint)}
                </>
              )}
            </>
          )}
          {sections.length === 0 &&
            (page === 'payments' ||
              page === 'products' ||
              page === 'stock' ||
              (totals.visits === 0 &&
                (page === 'clients' ||
                  (page === 'services' && !shown.servicesRanking?.unsold.length)))) && (
              <Text role="status" style={styles.muted}>
                {labels.empty}
              </Text>
            )}
        </>
      )}
    </View>
  );
  function csvButton(kind: CsvKind, label: string, hint: string) {
    return (
      <View style={{ gap: 4 }}>
        <Button
          kind={kind === 'visits' ? 'primary' : 'secondary'}
          label={label}
          busy={csvBusy}
          onPress={() => void downloadCsv(kind)}
        />
        {csvInfo?.kind === kind && <ErrorText>{csvInfo.message}</ErrorText>}
        <ReportHint text={hint} />
      </View>
    );
  }
  return (
    <ShowAllLabel.Provider value={labels.showAll}>
      <FlatList
        key={page ?? 'overview'}
        renderScrollComponent={renderFormScroll}
        contentContainerStyle={styles.screen}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} />}
        ListHeaderComponent={header}
        ListHeaderComponentStyle={sections.length ? gaps.header : undefined}
        ItemSeparatorComponent={gaps.row}
        style={{ backgroundColor: colors.background }}
        data={sections}
        initialNumToRender={sections.length}
        removeClippedSubviews={false}
        renderItem={renderReportSection}
        keyExtractor={reportSectionKey}
      />
    </ShowAllLabel.Provider>
  );
}

export function ReportStatement({
  api,
  salon,
  today,
  locale,
  t,
}: Pick<Parameters<typeof ReportsScreen>[0], 'api' | 'salon' | 'today' | 'locale' | 't'>) {
  return salon.role === 'staff' ? (
    <MyStatementSection
      key={JSON.stringify([salon.orgId, salon.locationId])}
      api={api}
      orgId={salon.orgId}
      locationId={salon.locationId}
      today={today}
      locale={locale}
      t={t}
    />
  ) : null;
}

function Rankings({
  report,
  r,
  money,
}: {
  report: SalonReport;
  r: Dictionary['reports'];
  money: (n: number) => string;
}) {
  const ranking = report.servicesRanking;
  return (
    <>
      {(['best', 'worst'] as const).map(
        (key) =>
          ranking[key].length > 0 && (
            <Card key={key}>
              <Text accessibilityRole="header" style={styles.section}>
                {r[key]}
              </Text>
              <ReportRows rows={ranking[key]}>
                {(row) => (
                  <Text style={{ color: colors.text }} key={row.id}>
                    {row.name} · {fill(r.weekdayVisits, { n: String(row.completed) })} ·{' '}
                    {money(row.revenueGrosze)}
                  </Text>
                )}
              </ReportRows>
            </Card>
          ),
      )}
      {ranking.unsold.length > 0 && (
        <Card>
          <Text accessibilityRole="header" style={styles.section}>
            {r.unsold}
          </Text>
          <ReportRows rows={ranking.unsold}>
            {(row) => (
              <Text style={{ color: colors.text }} key={row.id}>
                {row.name} · {money(row.priceGrosze)}
              </Text>
            )}
          </ReportRows>
        </Card>
      )}
    </>
  );
}

function ReportSeparator() {
  return <View style={{ height: 6 }} />;
}

function UnbookedSeparator() {
  return <View style={{ height: 8 }} />;
}

function Deliveries({
  title,
  value,
  children,
}: {
  title: string;
  value: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ReportLink title={title} value={value} expanded={open} onPress={() => setOpen(!open)} />
      {open && children}
    </>
  );
}

function ReportHint({ text }: { text: string }) {
  return <Text style={styles.small}>{text}</Text>;
}

type CsvKind = 'visits' | 'till' | 'payout' | 'products' | 'stock-history';
type Breakdown = SalonReport['services'][number];
const breakdownKey = (row: Breakdown) => row.id;

const BreakdownTables = memo(function BreakdownTables({
  report,
  r,
  money,
}: {
  report: SalonReport;
  r: Dictionary['reports'];
  money: (hundredths: number) => string;
}) {
  const groups = useMemo(
    () => [
      { key: 'services', title: r.byService, rows: report.services },
      {
        key: 'categories',
        title: r.byCategory,
        rows: report.categories.map((c) => ({
          ...c,
          id: c.id ?? 'none',
          name: c.name ?? r.noCategory,
        })),
      },
    ],
    [report, r],
  );
  const renderRow = useCallback(
    ({ item, index }: { item: Breakdown; index: number }) => (
      <BreakdownRow row={item} divided={index > 0} r={r} money={money} />
    ),
    [r, money],
  );
  return (
    <>
      {groups
        .filter((group) => group.rows.length > 0)
        .map((group) => (
          <View key={group.key} style={{ gap: 8 }}>
            <Text style={styles.section}>{group.title}</Text>
            <Card>
              <ReportList
                windowSize={5}
                data={group.rows}
                keyExtractor={breakdownKey}
                renderItem={renderRow}
              />
            </Card>
          </View>
        ))}
    </>
  );
});

const BreakdownRow = memo(function BreakdownRow({
  row,
  divided,
  r,
  money,
}: {
  row: Breakdown;
  divided: boolean;
  r: Dictionary['reports'];
  money: (hundredths: number) => string;
}) {
  return (
    <View style={[styles.tableRow, divided && styles.tableDivider]}>
      <View style={styles.cardTop}>
        <Text style={styles.name}>{row.name}</Text>
        <Text style={styles.name}>{money(row.revenueGrosze)}</Text>
      </View>
      <Text style={styles.muted}>
        {fill(r.row, {
          completed: String(row.completed),
          noShow: String(row.noShow),
        })}
      </Text>
      {row.cancelledByClient + row.cancelledBySalon > 0 ? (
        <Text style={styles.muted}>
          {fill(r.rowCancelled, {
            n: String(row.cancelledByClient + row.cancelledBySalon),
            split: fill(r.cancelledSplit, {
              client: String(row.cancelledByClient),
              salon: String(row.cancelledBySalon),
            }),
          })}
        </Text>
      ) : null}
    </View>
  );
});

type ReportSection = { key: string; render: () => ReactElement };
const reportSectionKey = (section: ReportSection) => section.key;
const SectionContent = memo(({ section }: { section: ReportSection }) => section.render());
const renderReportSection = ({ item }: { item: ReportSection }) => (
  <Card>
    <SectionContent section={item} />
  </Card>
);

const gaps = listGap(12);

const styles = themedStyles(() => ({
  screen: { padding: 16 },
  header: { gap: 12 },
  row: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  period: {
    maxWidth: '100%',
    flexGrow: 1,
    minWidth: 44,
    paddingHorizontal: 2,
    paddingVertical: 9,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  selected: { backgroundColor: colors.accent, borderColor: colors.accent },
  periodText: {
    color: colors.ink,
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
    maxWidth: '100%',
  },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  stockStat: { flexBasis: 'auto', minWidth: '28%', paddingHorizontal: 7 },
  stat: {
    flexGrow: 1,
    flexBasis: 155,
    flexShrink: 1,
    maxWidth: '100%',
    backgroundColor: colors.card,
    borderRadius: 14,
    padding: 10,
    borderWidth: 1,
    borderColor: colors.line,
    gap: 2,
  },
  value: { fontSize: 17, fontWeight: '700', color: colors.ink },
  section: { fontSize: 16, fontWeight: '700', color: colors.ink },
  muted: { maxWidth: '100%', color: colors.muted, fontSize: 15 },
  small: { maxWidth: '100%', color: colors.muted, fontSize: 13 },
  tableRow: { gap: 4 },
  tableDivider: { marginTop: 4, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 8 },
  inventory: { alignItems: 'center', paddingVertical: 6 },
  cardTop: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 },
  name: { maxWidth: '100%', fontSize: 16, fontWeight: '600', color: colors.ink, flexShrink: 1 },
  trend: { fontSize: 13, fontWeight: '600', color: colors.danger },
  trendUp: { color: colors.ink },
  weekday: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  weekdayName: { width: 110, color: colors.ink, fontSize: 14 },
  bar: { flex: 1, height: 8, backgroundColor: colors.line, borderRadius: 4, overflow: 'hidden' },
  barFill: { height: '100%', backgroundColor: colors.chart },
  dayRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, rowGap: 2 },
  dayName: { minWidth: 60, maxWidth: '100%', color: colors.ink, fontSize: 13 },
  dayValue: { minWidth: 84, maxWidth: '100%', textAlign: 'right', color: colors.ink, fontSize: 13 },
  dayVisits: {
    minWidth: 22,
    maxWidth: '100%',
    textAlign: 'right',
    color: colors.muted,
    fontSize: 13,
  },
  bestDay: { fontWeight: '700' },
}));
