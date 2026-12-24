import { memo } from 'react';
import { Text, View, StyleSheet } from 'react-native';
import type { Locale, SalonReport } from '../api';
import { percentText } from '../commissions';
import { fill, type Dictionary } from '../i18n';
import { reportAmounts } from '../reports';
import { Card, colors, Disclosure } from '../ui';

export const ReportOverview = memo(function ReportOverview({
  report,
  r,
  money,
  locale,
}: {
  report: SalonReport;
  r: Dictionary['reports'];
  money: (n: number) => string;
  locale: Locale;
}) {
  const { turnover, owner, payout } = reportAmounts(report);
  const metrics = [
    [r.turnover, turnover],
    [r.ownerEarnings, owner],
    [report.scope === 'own' ? r.ownPayout : r.teamPayout, payout],
  ] as const;
  const { series, servicesRanking } = report;
  const highest = Math.max(0, ...series.map((p) => p.revenueGrosze));
  const lowest = Math.min(0, ...series.map((p) => p.revenueGrosze));
  const span = highest - lowest || 1;
  return (
    <View style={{ gap: 10 }}>
      <View testID="report-summary" style={styles.group}>
        {metrics.map(
          ([label, amount]) =>
            amount !== null && (
              <View
                key={label}
                accessible
                role="group"
                accessibilityLabel={label + ' · ' + money(amount)}
                style={styles.metric}
              >
                <Text style={styles.label}>{label}</Text>
                <Text style={styles.amount}>{money(amount)}</Text>
              </View>
            ),
        )}
      </View>
      {series.length > 0 && (
        <Card>
          <Text accessibilityRole="header" style={styles.title}>
            {report.granularity === 'month' ? r.chartMonths : r.chartDays}
          </Text>
          <View style={styles.chart}>
            {series.map((point) => (
              <View
                key={point.key}
                accessible
                accessibilityRole="image"
                accessibilityLabel={point.key + ' · ' + money(point.revenueGrosze)}
                style={styles.column}
              >
                <View
                  style={{
                    position: 'absolute',
                    bottom: (80 * (Math.max(0, -lowest) + Math.min(0, point.revenueGrosze))) / span,
                    height: (80 * Math.abs(point.revenueGrosze)) / span,
                    backgroundColor: colors.ink,
                    left: 0,
                    right: 0,
                    maxWidth: 40,
                  }}
                />
              </View>
            ))}
          </View>
          <View style={styles.axis}>
            <Text>{series[0]?.key}</Text>
            {series.length > 1 && <Text>{series[series.length - 1]?.key}</Text>}
          </View>
        </Card>
      )}
      {(['best', 'worst'] as const).map((key) => (
        <Card key={key}>
          <Text accessibilityRole="header" style={styles.title}>
            {r[key]}
          </Text>
          {servicesRanking[key].length ? (
            servicesRanking[key].map((row) => (
              <Text key={row.id}>
                {row.name} · {fill(r.weekdayVisits, { n: String(row.completed) })} ·{' '}
                {money(row.revenueGrosze)}
              </Text>
            ))
          ) : (
            <Text style={styles.label}>{r.noSales}</Text>
          )}
        </Card>
      ))}
      {servicesRanking.unsold.length > 0 && (
        <Disclosure label={r.unsold}>
          {servicesRanking.unsold.map((row) => (
            <Text key={row.id}>
              {row.name} · {money(row.priceGrosze)}
            </Text>
          ))}
        </Disclosure>
      )}
      {report.payouts.length > 0 && (
        <Card>
          <Text accessibilityRole="header" style={styles.title}>
            {report.scope === 'own' ? r.ownPayout : r.teamPayout}
          </Text>
          {report.payouts.map((row) => (
            <View key={row.staffId} testID={`report-payout-${row.staffId}`}>
              <Text accessibilityRole="header" style={styles.title}>
                {row.name}
              </Text>
              <Text style={styles.payoutDetail}>
                {fill(r.payoutDetail, {
                  count: String(row.servicesCount),
                  revenue: money(row.revenueGrosze),
                  percent:
                    row.commissionPercent === null
                      ? r.commissionNone
                      : `${percentText(row.commissionPercent, locale)} = ${money(row.commissionGrosze)}`,
                  payout: money(row.payoutGrosze),
                  tips: money(row.tipsGrosze),
                })}
                {row.productCommissionPercent > 0 &&
                  fill(r.payoutRowProducts, {
                    products: money(row.productsGrosze),
                    commission: `${percentText(row.productCommissionPercent, locale)} = ${money(row.productCommissionGrosze)}`,
                  })}
              </Text>
            </View>
          ))}
        </Card>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  payoutDetail: { paddingEnd: 8 },
  group: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  metric: {
    flexBasis: 220,
    flexShrink: 1,
    maxWidth: '100%',
    flexGrow: 1,
    backgroundColor: colors.card,
    borderRadius: 14,
    padding: 10,
  },
  title: { color: colors.ink, fontSize: 16, fontWeight: '600' },
  label: { color: colors.muted, fontSize: 14 },
  amount: { color: colors.ink, fontWeight: '700', fontSize: 20 },
  chart: {
    height: 81,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 1,
    borderBottomWidth: 1,
    borderColor: colors.line,
  },
  column: { flex: 1, height: 80 },
  axis: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
});
