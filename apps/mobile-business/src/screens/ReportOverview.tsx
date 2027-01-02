import { memo, useMemo, useRef, useState } from 'react';
import { Platform, type GestureResponderEvent, Text, View } from 'react-native';
import type { Locale, SalonReport } from '../api';
import { fill, type Dictionary } from '../i18n';
import { wholeYear } from '../reportCalendar';
import { Card, colors, Pressable } from '../ui';
import { reportPeriodWords } from './reportPeriodWords';
import {
  reportCount,
  reportDate,
  reportDates,
  reportLabels,
  reportPointTitle,
} from './reportLabels';
import { themedStyles } from '../theme';

export type ReportPage =
  'services' | 'team' | 'products' | 'stock' | 'clients' | 'payments' | 'files';

export function reportTitles(r: Dictionary['reports'], locale: Locale) {
  const labels = reportLabels[locale];
  return {
    services: r.byService,
    team: labels.team,
    products: r.commissionProducts,
    stock: labels.stock,
    clients: r.clients,
    payments: labels.payments,
    files: labels.files,
  };
}

export function ReportLink({
  title,
  value,
  onPress,
  testID,
  expanded,
}: {
  title: string;
  value?: string;
  onPress: () => void;
  testID?: string;
  expanded?: boolean;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={value ? title + ' · ' + value : title}
      accessibilityState={{ expanded }}
      aria-expanded={expanded}
      onPress={onPress}
      style={({ pressed }) => [styles.link, pressed && { opacity: 0.6 }]}
    >
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.value}>
        {value ? value + ' ' : ''}
        {expanded ? '⌄' : '›'}
      </Text>
    </Pressable>
  );
}

export const ReportOverview = memo(function ReportOverview({
  report,
  r,
  money,
  locale,
  open,
  openDay,
}: {
  report: SalonReport;
  r: Dictionary['reports'];
  money: (n: number) => string;
  locale: Locale;
  openDay?: (day: string) => void;
  open: (page: ReportPage) => void;
}) {
  const labels = reportLabels[locale];
  const titles = reportTitles(r, locale);
  const { totals, products, stocktakes, deliveries, staff, payouts } = report;
  const series = useMemo(
    () =>
      Array.isArray(report.series)
        ? report.series.filter(
            (point) =>
              typeof point?.key === 'string' && point.key && Number.isFinite(point.revenueGrosze),
          )
        : [],
    [report.series],
  );
  const staffRows = Array.isArray(staff) ? staff.filter((row) => row != null) : [];
  const staffIds = new Set(staffRows.map((row) => row.id));
  const payoutOnly = new Set<string>();
  if (Array.isArray(payouts)) {
    for (const row of payouts) {
      if (row?.staffId && !staffIds.has(row.staffId)) payoutOnly.add(row.staffId);
    }
  }
  const spansYears = report.from?.slice(0, 4) !== report.to?.slice(0, 4);
  const dates = useMemo(() => {
    const repeatedMonth = report.granularity === 'month' && series.length > 12;
    return series.map(({ key }) => {
      const axis = reportDate(key, locale, repeatedMonth);
      return { axis, spoken: spansYears && !repeatedMonth ? reportDate(key, locale, true) : axis };
    });
  }, [series, locale, report.granularity, spansYears]);
  const highest = Math.max(0, ...series.map((p) => p.revenueGrosze));
  const lowest = Math.min(0, ...series.map((p) => p.revenueGrosze));
  const span = highest - lowest || 1;
  const revenue = Number.isFinite(totals?.revenueGrosze) ? money(totals.revenueGrosze) : '—';
  const [selected, setSelected] = useState<string | null>(null);
  const point = series.find((item) => item.key === selected);
  const amount = point ? money(point.revenueGrosze) : revenue;
  const year = report.from && report.to ? wholeYear(report.from, report.to) : null;
  const title = point
    ? reportPointTitle(point.key, locale)
    : labels.revenue +
      (report.from && report.to
        ? ' · ' +
          (year
            ? fill(reportPeriodWords[locale].yearOf, { year })
            : reportDates(report.from, report.to, locale))
        : '');
  const spokenTitle =
    point && spansYears && report.granularity !== 'month'
      ? title + ' ' + point.key.slice(0, 4)
      : title;
  const width = useRef(0);
  const gesture = useRef({ x: 0, y: 0, left: 0, dragged: false });

  function selectAt(event: GestureResponderEvent) {
    if (!width.current) return;
    const x = event.nativeEvent.pageX - gesture.current.left;
    const index = Math.floor((x * series.length) / width.current);
    setSelected(series[Math.max(0, Math.min(series.length - 1, index))]!.key);
  }

  const stock = stocktakes?.extraQuantity
    ? ([labels.extra, stocktakes.extraQuantity] as const)
    : stocktakes?.missingQuantity
      ? ([labels.missing, stocktakes.missingQuantity] as const)
      : ([labels.received, deliveries?.quantity] as const);
  const rows: [ReportPage, string?][] = [
    ['services', revenue],
    ['team', reportCount(locale, 'staff', staffRows.length + payoutOnly.size)],
    ['products', Number.isFinite(products?.totalGrosze) ? money(products.totalGrosze) : '—'],
  ];
  if (report.scope === 'location')
    rows.push([
      'stock',
      stock[1] == null
        ? undefined
        : stock[0].toLocaleLowerCase(locale) +
          ' ' +
          fill(r.deliveriesPieces, { n: String(stock[1]) }),
    ]);
  rows.push(['clients', labels.clients], ['payments', reportCount(locale, 'paid', totals?.paid)]);
  if (
    report.scope === 'location' ||
    totals?.visits > 0 ||
    products?.quantity > 0 ||
    (Number.isFinite(products?.totalGrosze) && products.totalGrosze !== 0)
  )
    rows.push(['files']);
  return (
    <>
      <View testID="report-summary">
        <Card>
          <View style={styles.head}>
            <View
              accessible
              role="group"
              accessibilityLiveRegion="polite"
              accessibilityLabel={spokenTitle + ' · ' + amount}
              style={styles.metric}
            >
              <Text style={styles.label}>{title}</Text>
              <Text style={styles.amount}>{amount}</Text>
            </View>
            {point && report.granularity !== 'month' && openDay && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={labels.openDay}
                onPress={() => openDay(point.key)}
                style={styles.action}
              >
                <Text style={styles.actionText}>{labels.openDay} ›</Text>
              </Pressable>
            )}
          </View>
          {series.length > 0 && (
            <>
              <View
                style={styles.chart}
                role="group"
                accessibilityLabel={report.granularity === 'month' ? r.chartMonths : r.chartDays}
                onLayout={(event) => {
                  width.current = event.nativeEvent.layout.width;
                }}
                onMoveShouldSetResponderCapture={({ nativeEvent }) => {
                  const dx = Math.abs(nativeEvent.pageX - gesture.current.x);
                  return dx > 4 && dx > Math.abs(nativeEvent.pageY - gesture.current.y);
                }}
                onResponderGrant={(event) => {
                  gesture.current.dragged = true;
                  selectAt(event);
                }}
                onResponderMove={selectAt}
                onResponderTerminationRequest={() => false}
              >
                {series.map((item, index) => {
                  const label = dates[index]!.spoken + ' · ' + money(item.revenueGrosze);
                  const active = point === item;
                  return (
                    <Pressable
                      key={item.key}
                      accessibilityRole="button"
                      accessibilityLabel={label}
                      accessibilityState={{ selected: active }}
                      aria-pressed={active}
                      onStartShouldSetResponderCapture={({ nativeEvent: e }) => {
                        // Anchor the entire plot to the touched column, even across nested scroll views.
                        gesture.current = {
                          x: e.pageX,
                          y: e.pageY,
                          left: e.pageX - e.locationX - (index * width.current) / series.length,
                          dragged: false,
                        };
                        return false;
                      }}
                      onPress={() => {
                        if (!gesture.current.dragged) setSelected(active ? null : item.key);
                        gesture.current.dragged = false;
                      }}
                      style={styles.column}
                    >
                      <View
                        pointerEvents="none"
                        style={styles.bar}
                        accessibilityRole="image"
                        accessibilityLabel={label}
                      >
                        <View
                          style={[
                            styles.fill,
                            {
                              opacity: point && !active ? 0.26 : 1,
                              bottom:
                                (plotHeight * (-lowest + Math.min(0, item.revenueGrosze))) / span,
                              height: Math.max(
                                active ? 2 : 0,
                                (plotHeight * Math.abs(item.revenueGrosze)) / span,
                              ),
                            },
                          ]}
                        />
                      </View>
                    </Pressable>
                  );
                })}
              </View>
              <View style={styles.axis}>
                <Text style={styles.label}>{dates[0]!.axis}</Text>
                {series.length > 2 && (
                  <Text style={styles.label}>
                    {dates[Math.floor((series.length - 1) / 2)]!.axis}
                  </Text>
                )}
                {series.length > 1 && (
                  <Text style={styles.label}>{dates[series.length - 1]!.axis}</Text>
                )}
              </View>
            </>
          )}
        </Card>
      </View>
      <View style={styles.links}>
        {rows.map(([page, value], i) => (
          <View key={page} style={i > 0 && styles.divider}>
            <ReportLink
              testID={'report-open-' + page}
              title={titles[page]}
              value={value}
              onPress={() => open(page)}
            />
          </View>
        ))}
      </View>
    </>
  );
});

const plotHeight = 106;
const styles = themedStyles(() => ({
  links: {
    backgroundColor: colors.card,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 14,
  },
  divider: { borderTopWidth: 1, borderTopColor: colors.line },
  link: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 6,
    paddingVertical: 9,
    minHeight: 44,
  },
  title: { color: colors.ink, fontSize: 15, fontWeight: '600', flexGrow: 1, maxWidth: '100%' },
  value: { color: colors.muted, fontSize: 15, marginLeft: 'auto', maxWidth: '100%' },
  label: { maxWidth: '100%', color: colors.muted, fontSize: 14 },
  amount: { color: colors.ink, fontWeight: '800', fontSize: 30 },
  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', columnGap: 6 },
  metric: { maxWidth: '100%', flexGrow: 1 },
  action: { maxWidth: '100%', marginLeft: 'auto', justifyContent: 'center' },
  actionText: { color: colors.ink, fontSize: 15, fontWeight: '600' },
  chart: {
    ...(Platform.OS === 'web' ? { touchAction: 'pan-y' } : {}),
    height: plotHeight + 1,
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'flex-end',
    borderBottomWidth: 1,
    borderColor: colors.line,
  },
  fill: {
    position: 'absolute',
    backgroundColor: colors.chart,
    left: 0,
    right: 0,
    maxWidth: 40,
    borderTopLeftRadius: 4,
    borderTopRightRadius: 4,
  },
  column: { flex: 1, minWidth: 0, height: plotHeight },
  bar: { flex: 1, marginHorizontal: 1 },
  axis: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
}));
