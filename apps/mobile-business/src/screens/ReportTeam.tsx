import { memo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { Locale, SalonReport, StaffList } from '../api';
import { fill, type Dictionary } from '../i18n';
import { reportAmounts } from '../reports';
import { Button, Card, colors, Pressable } from '../ui';
import { percentOf } from './dayNetWords';
import { reportCount, reportLabels } from './reportLabels';
import { ReportRows } from './ReportList';

type Props = {
  report: SalonReport;
  r: Dictionary['reports'];
  locale: Locale;
  money: (n: number) => string;
  /** The salon's specialists; with `onAnalysis` the ones who earned nothing are listed too. */
  team?: StaffList;
  analysisLabel?: string;
  /** Opens a specialist's «Анализ»; not used in a specialist's own report. */
  onAnalysis?: (person: { id: string; name: string }) => void;
};

export const ReportTeam = memo(function ReportTeam({
  report,
  r,
  locale,
  money,
  team = [],
  analysisLabel = '',
  onAnalysis,
}: Props) {
  const [selected, setSelected] = useState<string | null>(null);
  const payouts = new Map(report.payouts?.map((row) => [row.staffId, row]));
  const rows = (report.staff ?? []).map((staff) => ({
    id: staff.id,
    name: staff.displayName,
    revenue: staff.revenueGrosze,
    visits: staff.completed,
    staff,
    payout: payouts.get(staff.id),
  }));
  const staffIds = new Set(rows.map((row) => row.id));
  const others = (report.payouts ?? [])
    .filter((row) => !staffIds.has(row.staffId))
    .map((payout) => ({
      id: payout.staffId,
      name: payout.name,
      revenue: payout.revenueGrosze,
      visits: payout.servicesCount,
      staff: undefined,
      payout,
    }));
  const people = [...rows, ...others].sort((a, b) => b.revenue - a.revenue);
  const highest = Math.max(1, ...people.map((row) => Math.abs(row.revenue)));
  const openAnalysis = report.scope === 'own' ? undefined : onAnalysis;
  const analysis = (id: string, name: string) =>
    openAnalysis && (
      <View style={styles.analysis}>
        <Button
          kind="link"
          compact
          label={`${analysisLabel} ›`}
          a11yLabel={`${analysisLabel}: ${name}`}
          onPress={() => openAnalysis({ id, name })}
        />
      </View>
    );
  const listed = new Set(people.map((row) => row.id));
  const idle = openAnalysis ? team.filter((row) => row.active && !listed.has(row.id)) : [];
  const hasPayoutTotal = report.payouts?.every((row) => Number.isFinite(row.payoutGrosze));
  const amounts = report.series
    ? reportAmounts({ ...report, payouts: hasPayoutTotal ? report.payouts : [] })
    : null;
  const labels = reportLabels[locale];
  return (
    <>
      {people.length === 0 && idle.length === 0 && (
        <Text role="status" style={styles.note}>
          {labels.empty}
        </Text>
      )}
      {people.length > 0 && (
        <Card>
          <ReportRows rows={people}>
            {({ id, name, revenue, visits, payout, staff }, index) => {
              const expanded = selected === id;
              const canExpand = payout && Number.isFinite(payout.payoutGrosze);
              const count = reportCount(locale, 'visits', visits);
              const summary = (
                <>
                  <View style={styles.row}>
                    <Text style={styles.bold}>{name}</Text>
                    <Text style={styles.bold}>
                      {money(revenue)}
                      {canExpand ? ' ›' : ''}
                    </Text>
                  </View>
                  <View
                    style={[styles.bar, { width: `${(100 * Math.abs(revenue)) / highest}%` }]}
                  />
                  <Text style={styles.note}>{count}</Text>
                </>
              );
              const servicePercent =
                payout && percentOf(payout.commissionPercent, payout.commissionBase, locale);
              const productPercent =
                payout &&
                percentOf(payout.productCommissionPercent, payout.productCommissionBase, locale);
              return (
                <View key={id} style={index > 0 && styles.divider}>
                  <View style={styles.person} testID={'report-payout-' + id}>
                    {canExpand ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={[name, money(revenue), count].join(' · ')}
                        accessibilityState={{ expanded }}
                        aria-expanded={expanded}
                        onPress={() => setSelected(expanded ? null : id)}
                      >
                        {summary}
                      </Pressable>
                    ) : (
                      summary
                    )}
                    {canExpand && expanded && (
                      <Text style={styles.detail}>
                        {fill(r.payoutDetail, {
                          count: String(payout.servicesCount),
                          revenue: money(payout.revenueGrosze),
                          // No percent beside an amount that steps by monthly revenue gave.
                          percent:
                            servicePercent !== null
                              ? `${servicePercent} = ${money(payout.commissionGrosze)}`
                              : payout.commissionGrosze
                                ? money(payout.commissionGrosze)
                                : r.commissionNone,
                          payout: money(payout.payoutGrosze),
                          tips: money(payout.tipsGrosze),
                        })}
                        {payout.productCommissionPercent > 0 &&
                          fill(r.payoutRowProducts, {
                            products: money(payout.productsGrosze),
                            commission:
                              (productPercent ? productPercent + ' = ' : '') +
                              money(payout.productCommissionGrosze),
                          })}
                      </Text>
                    )}
                    {staff && (!canExpand || expanded) && (
                      <>
                        <Text style={styles.note}>
                          {fill(r.row, {
                            completed: String(staff.completed),
                            noShow: String(staff.noShow),
                          })}
                        </Text>
                        {staff.cancelledByClient + staff.cancelledBySalon > 0 && (
                          <Text style={styles.note}>
                            {fill(r.rowCancelled, {
                              n: String(staff.cancelledByClient + staff.cancelledBySalon),
                              split: fill(r.cancelledSplit, {
                                client: String(staff.cancelledByClient),
                                salon: String(staff.cancelledBySalon),
                              }),
                            })}
                          </Text>
                        )}
                      </>
                    )}
                  </View>
                  {analysis(id, name)}
                </View>
              );
            }}
          </ReportRows>
        </Card>
      )}
      {idle.length > 0 && (
        <Card>
          <ReportRows rows={idle}>
            {({ id, displayName }, index) => (
              <View key={id} style={[styles.row, index > 0 && styles.divider]}>
                <Text style={styles.bold}>{displayName}</Text>
                {analysis(id, displayName)}
              </View>
            )}
          </ReportRows>
        </Card>
      )}
      {report.payouts?.some((row) => Number.isFinite(row.payoutGrosze)) && (
        <Text style={styles.note}>{labels.tap}</Text>
      )}
      {amounts && (
        <View testID="report-team-totals">
          <Card>
            {(
              [
                [r.turnover, amounts.turnover],
                [r.ownerEarnings, amounts.owner],
                [
                  report.scope === 'own' ? r.ownPayout : r.teamPayout,
                  hasPayoutTotal ? amounts.payout : null,
                ],
              ] as const
            ).map(
              ([label, amount]) =>
                amount != null && (
                  <View
                    key={label}
                    accessible
                    role="group"
                    accessibilityLabel={label + ' · ' + money(amount)}
                    style={styles.row}
                  >
                    <Text style={styles.note}>{label}</Text>
                    <Text style={styles.bold}>{money(amount)}</Text>
                  </View>
                ),
            )}
          </Card>
        </View>
      )}
    </>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 6,
    alignItems: 'center',
  },
  analysis: { alignItems: 'flex-start', marginStart: -10 },
  person: { gap: 6, paddingVertical: 8 },
  divider: { borderTopWidth: 1, borderTopColor: colors.line },
  bold: { fontSize: 16, fontWeight: '700', maxWidth: '100%', color: colors.ink },
  note: { fontSize: 14, color: colors.muted, maxWidth: '100%' },
  detail: { paddingEnd: 8, color: colors.ink },
  bar: {
    height: 8,
    backgroundColor: colors.tabActive,
    borderTopRightRadius: 4,
    borderBottomRightRadius: 4,
    marginVertical: 8,
  },
});
