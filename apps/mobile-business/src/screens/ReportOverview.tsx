import { memo } from 'react';
import { Text, View, StyleSheet } from 'react-native';
import type { Locale, SalonReport } from '../api';
import { fill, type Dictionary } from '../i18n';
import { Card, colors, Pressable } from '../ui';
import { reportCount, reportDate, reportLabels } from './reportLabels';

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
}: {
  report: SalonReport;
  r: Dictionary['reports'];
  money: (n: number) => string;
  locale: Locale;
  open: (page: ReportPage) => void;
}) {
  const labels = reportLabels[locale];
  const titles = reportTitles(r, locale);
  const { series = [], totals, products, stocktakes, deliveries, staff, payouts } = report;
  const highest = Math.max(0, ...series.map((p) => p.revenueGrosze));
  const lowest = Math.min(0, ...series.map((p) => p.revenueGrosze));
  const span = highest - lowest || 1;
  const revenue = money(totals.revenueGrosze);
  const stock = stocktakes.extraQuantity
    ? ([labels.extra, stocktakes.extraQuantity] as const)
    : stocktakes.missingQuantity
      ? ([labels.missing, stocktakes.missingQuantity] as const)
      : ([labels.received, deliveries.quantity] as const);
  const rows: [ReportPage, string?][] = [
    ['services', revenue],
    ['team', reportCount(locale, 'staff', staff.length || payouts?.length || 0)],
    ['products', money(products.totalGrosze)],
  ];
  if (report.scope === 'location')
    rows.push([
      'stock',
      stock[0].toLocaleLowerCase(locale) + ' ' + fill(r.deliveriesPieces, { n: String(stock[1]) }),
    ]);
  rows.push(['clients', labels.clients], ['payments', reportCount(locale, 'paid', totals.paid)]);
  if (
    report.scope === 'location' ||
    totals.visits > 0 ||
    products.quantity > 0 ||
    products.totalGrosze !== 0
  )
    rows.push(['files']);
  return (
    <>
      <View testID="report-summary">
        <Card>
          <View accessible role="group" accessibilityLabel={labels.revenue + ' · ' + revenue}>
            <Text style={styles.label}>{labels.revenue}</Text>
            <Text style={styles.amount}>{revenue}</Text>
          </View>
          {series.length > 0 && (
            <>
              <View
                style={styles.chart}
                role="group"
                accessibilityLabel={report.granularity === 'month' ? r.chartMonths : r.chartDays}
              >
                {series.map((point) => (
                  <View
                    key={point.key}
                    accessible
                    accessibilityRole="image"
                    accessibilityLabel={
                      reportDate(point.key, locale) + ' · ' + money(point.revenueGrosze)
                    }
                    style={styles.column}
                  >
                    <View
                      style={[
                        styles.fill,
                        {
                          bottom: (70 * (-lowest + Math.min(0, point.revenueGrosze))) / span,
                          height: (70 * Math.abs(point.revenueGrosze)) / span,
                        },
                      ]}
                    />
                  </View>
                ))}
              </View>
              <View style={styles.axis}>
                <Text style={styles.label}>{reportDate(series[0]!.key, locale)}</Text>
                {series.length > 1 && (
                  <Text style={styles.label}>
                    {reportDate(series[series.length - 1]!.key, locale)}
                  </Text>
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

const styles = StyleSheet.create({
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
  label: { color: colors.muted, fontSize: 14 },
  amount: { color: colors.ink, fontWeight: '800', fontSize: 30 },
  chart: {
    height: 71,
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 2,
    borderBottomWidth: 1,
    borderColor: colors.line,
  },
  fill: {
    position: 'absolute',
    backgroundColor: colors.tabActive,
    left: 0,
    right: 0,
    maxWidth: 40,
    borderTopLeftRadius: 4,
    borderTopRightRadius: 4,
  },
  column: { flex: 1, height: 70 },
  axis: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
});
