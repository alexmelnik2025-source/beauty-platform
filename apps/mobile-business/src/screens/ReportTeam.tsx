import { memo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { Locale, SalonReport } from '../api';
import { fill, type Dictionary } from '../i18n';
import { reportAmounts } from '../reports';
import { Card, colors, Pressable } from '../ui';
import { percentOf } from './dayNetWords';
import { reportCount, reportLabels } from './reportLabels';
import { ReportRows } from './ReportList';

type Props = {
  report: SalonReport;
  r: Dictionary['reports'];
  locale: Locale;
  money: (n: number) => string;
};

export const ReportTeam = memo(function ReportTeam({ report, r, locale, money }: Props) {
  const [selected, setSelected] = useState<string | null>(null);
  const payouts = new Map(report.payouts?.map((row) => [row.staffId, row]));
  const rows = report.staff.map((staff) => ({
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
  const amounts = report.series ? reportAmounts(report) : null;
  const labels = reportLabels[locale];
  return (
    <>
      {people.length > 0 && (
        <Card>
          <ReportRows rows={people}>
            {({ id, name, revenue, visits, payout, staff }, index) => {
              const expanded = selected === id;
              const count = reportCount(locale, 'visits', visits);
              const summary = (
                <>
                  <View style={styles.row}>
                    <Text style={styles.bold}>{name}</Text>
                    <Text style={styles.bold}>
                      {money(revenue)}
                      {payout ? ' ›' : ''}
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
                <View
                  key={id}
                  style={[styles.person, index > 0 && styles.divider]}
                  testID={'report-payout-' + id}
                >
                  {payout ? (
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
                  {payout && expanded && (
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
                  {staff && (!payout || expanded) && (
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
              );
            }}
          </ReportRows>
        </Card>
      )}
      {payouts.size > 0 && <Text style={styles.note}>{labels.tap}</Text>}
      {amounts && (
        <View testID="report-team-totals">
          <Card>
            {(
              [
                [r.turnover, amounts.turnover],
                [r.ownerEarnings, amounts.owner],
                [report.scope === 'own' ? r.ownPayout : r.teamPayout, amounts.payout],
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
