import { rateStepWords } from './rateStepWords';
import { useState, type ReactNode } from 'react';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { DayNet, DaySummary, Locale } from '../api';
import { dayTitle } from '../day';
import { dayMoney } from '../daySummary';
import { fill, type Dictionary } from '../i18n';
import { Card, colors, Pressable } from '../ui';
import { calendarHeaderWords, visitCount } from './calendarHeaderWords';
import { dayMoneyWords } from './dayMoneyWords';
import { percentOf } from './dayNetWords';
import { DayNetSummary } from './DayNetSummary';

export function DaySummaryMoney({
  report,
  locale,
  date,
  money,
  problem,
  net,
  onVat,
  t,
}: {
  report: DaySummary;
  locale: Locale;
  date: string;
  money: (amount: number) => string;
  /** Why the figures shown could not be refreshed. */
  problem: ReactNode;
  /** For the owner: VAT, commissions and purchase costs of the day. */
  net?: DayNet | null;
  onVat?: () => void;
  t: Dictionary;
}) {
  const [selected, select] = useState<string | null>(null);
  const w = dayMoneyWords[locale];
  const header = calendarHeaderWords[locale];
  const own = report.scope === 'own';
  const person = own ? undefined : report.staff.find((p) => p.id === selected);
  const close = () => select(null);
  const row = (label: string, amount: number, hint?: string, sign = '', bold = false) => (
    <View style={s.row}>
      <View style={s.column}>
        <Text style={bold ? s.bold : s.label}>{label}</Text>
        {hint && <Text style={s.hint}>{hint}</Text>}
      </View>
      <Text style={[s.bold, bold && s.total]}>
        {sign}
        {money(amount)}
      </Text>
    </View>
  );
  const hero = (label: string, value: number) => (
    <View style={s.hero}>
      <Text style={s.hint}>{label}</Text>
      <Text style={s.amount}>{money(value)}</Text>
    </View>
  );
  const balance = (
    a: ReturnType<typeof dayMoney>,
    share: number,
    single = false,
    unassigned = 0,
  ) => (
    <Card>
      {row(w.services, a.services)}
      {row(w.products, a.products - unassigned, undefined, '+ ')}
      {unassigned > 0 && row(w.unassigned, unassigned, undefined, '+ ')}
      {a.dueTips > 0 && row(w.tips, a.dueTips, undefined, '+ ')}
      {row(w.total, a.total, undefined, '', true)}
      {row(single ? w.person : w.team, a.payout, undefined, '− ')}
      {/* With VAT and purchase costs known, what stays is said once: at the top of the day. */}
      {!net && <View style={s.rule}>{hero(w.salon, share)}</View>}
    </Card>
  );
  const breakdown = (a: ReturnType<typeof dayMoney>) => (
    <Card>
      {person ? (
        <Text accessibilityRole="header" style={s.bold}>
          {w.breakdown}
        </Text>
      ) : (
        hero(w.own, a.payout)
      )}
      {row(
        w.fromServices,
        a.servicePay,
        person
          ? (percentOf(person.commissionPercent ?? 0, person.commissionBase, locale) ?? undefined)
          : visitCount(a.visits, locale),
      )}
      {a.monthTopUp > 0 && row(rateStepWords[locale].topUp, a.monthTopUp)}
      {row(
        w.fromProducts,
        a.productPay,
        person
          ? (percentOf(
              person.productCommissionPercent ?? 0,
              person.productCommissionBase,
              locale,
            ) ?? undefined)
          : fill(w.sold, { n: String(a.quantity) }),
      )}
      {a.dueTips > 0 && row(w.tips, a.dueTips)}
    </Card>
  );
  if (own)
    return (
      <>
        {problem}
        {breakdown(dayMoney(report.staff))}
      </>
    );
  const unassigned = report.unassignedProductsGrosze ?? 0;
  const all = dayMoney(report.staff, unassigned);
  const detail = person && dayMoney([person]);
  return (
    <>
      {problem}
      {net ? (
        <DayNetSummary net={net} locale={locale} money={money} t={t} onVat={onVat} />
      ) : (
        balance(all, report.ownerShareGrosze ?? all.share, false, unassigned)
      )}
      {report.staff.length > 0 && (
        <Card>
          <Text accessibilityRole="header" style={s.bold}>
            {header.byStaff}
          </Text>
          {report.staff.map((p) => {
            const a = dayMoney([p]);
            return (
              <Pressable
                key={p.id}
                accessibilityRole="button"
                onPress={() => select(p.id)}
                style={s.row}
              >
                <View style={s.column}>
                  <Text style={s.bold}>{p.name}</Text>
                  <Text style={s.hint}>
                    {w.sum} {money(a.total)}
                  </Text>
                </View>
                <View style={s.right}>
                  <Text style={s.hint}>{w.gets}</Text>
                  <Text style={s.bold}>{money(a.payout)} ›</Text>
                </View>
              </Pressable>
            );
          })}
        </Card>
      )}
      {person && detail && (
        <Modal visible onRequestClose={close}>
          <SafeAreaView style={s.screen}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={header.title}
              onPress={close}
              style={s.back}
            >
              <Text style={s.bold}>‹ {header.title}</Text>
            </Pressable>
            <ScrollView contentContainerStyle={s.content}>
              <View style={s.heading}>
                <Text accessibilityRole="header" style={s.title}>
                  {person.name}
                </Text>
                <Text style={s.hint}>{dayTitle(date, locale)}</Text>
              </View>
              {problem}
              {balance(detail, detail.share, true)}
              {breakdown(detail)}
            </ScrollView>
          </SafeAreaView>
        </Modal>
      )}
    </>
  );
}
const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  back: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 14, alignSelf: 'flex-start' },
  content: { padding: 12, gap: 12 },
  heading: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 6,
  },
  title: { fontSize: 26, fontWeight: '700', color: colors.ink, flexShrink: 1 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 6,
    minHeight: 44,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderColor: colors.line,
  },
  column: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto' },
  right: { alignItems: 'flex-end', marginLeft: 'auto', maxWidth: '100%' },
  label: { color: colors.ink, fontSize: 16 },
  hint: { color: colors.muted, fontSize: 14, flexShrink: 1 },
  bold: { color: colors.ink, fontSize: 16, fontWeight: '700', flexShrink: 1 },
  total: { fontSize: 18 },
  rule: { borderTopWidth: 2, borderColor: colors.ink, marginTop: -5, paddingTop: 10 },
  hero: { gap: 2, paddingBottom: 4 },
  amount: { fontSize: 32, fontWeight: '800', color: colors.ink },
});
