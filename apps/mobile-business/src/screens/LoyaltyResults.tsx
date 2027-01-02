import { useState } from 'react';
import { Text, View } from 'react-native';
import type { BusinessApi, Locale, LoyaltyResults as Results } from '../api';
import { intlLocale } from '../american';
import { fill, type Dictionary } from '../i18n';
import { loyaltyMoney } from '../loyalty';
import { loyaltyResultsWords } from '../loyaltyResultsWords';
import { themedStyles } from '../theme';
import { Card, colors, ErrorText, Pressable } from '../ui';
import { styles as layout } from './LoyaltyControls';
import type { SalonChoice } from './SalonsScreen';
import { loyaltyResults, RESULT_MONTHS, useLoyaltyLoad } from './useLoyaltyLoad';

/**
 * N16 "Wyniki" (docs/vibni/bonusy-9-programma.png, on the right): what the program gave and cost,
 * a currency at a time, and who came again with and without bonuses. Owner and managers only.
 */
export function LoyaltyResults(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
}) {
  const w = loyaltyResultsWords[props.locale];
  const [months, setMonths] = useState<(typeof RESULT_MONTHS)[number]>(3);
  return (
    <View style={{ gap: 12 }}>
      <View role="group" aria-label={w.title} style={layout.track}>
        {RESULT_MONTHS.map((value, i) => {
          const label = [w.month, w.quarter, w.year][i]!;
          const selected = value === months;
          return (
            <Pressable
              key={value}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityState={{ selected }}
              aria-pressed={selected}
              onPress={() => setMonths(value)}
              style={[layout.segment, styles.period, selected && layout.black]}
            >
              <Text style={[layout.bold, styles.centered, selected && layout.white]}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
      <Period key={months} {...props} months={months} />
    </View>
  );
}

function Period({
  api,
  t,
  locale,
  salon,
  months,
}: Parameters<typeof LoyaltyResults>[0] & { months: (typeof RESULT_MONTHS)[number] }) {
  const w = loyaltyResultsWords[locale];
  const { data, notice } = useLoyaltyLoad(
    loyaltyResults(api, salon)[months],
    t,
    `${w.title} · ${[w.month, w.quarter, w.year][RESULT_MONTHS.indexOf(months)]}`,
  );
  if (!data) return notice ? <View>{notice}</View> : <ErrorText>{t.error.generic}</ErrorText>;
  return (
    <>
      {data.wholeSalon ? null : <Text style={layout.muted}>{w.branches}</Text>}
      {data.currencies.map((row) => (
        <Currency
          key={row.currency}
          row={row}
          several={data.currencies.length > 1}
          locale={locale}
        />
      ))}
      <Returns returns={data.returns} locale={locale} />
      {notice}
    </>
  );
}

function Currency({
  row,
  several,
  locale,
}: {
  row: Results['currencies'][number];
  several: boolean;
  locale: Locale;
}) {
  const w = loyaltyResultsWords[locale];
  const money = (grosze: number) => loyaltyMoney(grosze / 100, row.currency, locale);
  return (
    <View role="group" aria-label={row.currency} style={{ gap: 12 }}>
      {several ? (
        <Text role="heading" style={layout.section}>
          {row.currency}
        </Text>
      ) : null}
      <View style={styles.pair}>
        {(
          [
            [w.issued, row.issuedGrosze],
            [w.spent, row.spentGrosze],
          ] as const
        ).map(([label, amount]) => (
          <View key={label} style={styles.tile}>
            <Text style={layout.muted}>{label}</Text>
            <Text style={styles.big}>{money(amount)}</Text>
          </View>
        ))}
      </View>
      <Card>
        {row.heldGrosze === null ? null : (
          <Line label={w.held} hint={w.heldHint} value={money(row.heldGrosze)} />
        )}
        {row.expiredGrosze === null ? null : (
          <Line label={w.expired} value={money(row.expiredGrosze)} />
        )}
        <Line
          label={w.cost}
          hint={w.costHint}
          value={
            row.costPercent === null
              ? w.nobody
              : `${row.costPercent.toLocaleString(intlLocale(locale))}%`
          }
        />
      </Card>
    </View>
  );
}

function Line({ label, hint, value }: { label: string; hint?: string; value: string }) {
  return (
    <View style={[layout.row, layout.wrap, { paddingVertical: 8 }]}>
      <View style={layout.details}>
        <Text style={layout.bold}>{label}</Text>
        {hint ? <Text style={layout.muted}>{hint}</Text> : null}
      </View>
      <Text style={[layout.bold, { maxWidth: '100%' }]}>{value}</Text>
    </View>
  );
}

function Returns({ returns, locale }: { returns: Results['returns']; locale: Locale }) {
  const w = loyaltyResultsWords[locale];
  const day = (date: string) =>
    new Date(date).toLocaleDateString(intlLocale(locale), {
      timeZone: 'UTC',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  const rows = [
    [w.withBonuses, returns.withBonuses, colors.accent],
    [w.withoutBonuses, returns.withoutBonuses, colors.muted],
  ] as const;
  return (
    <>
      <Text role="heading" style={layout.section}>
        {w.returned}
      </Text>
      <Card>
        <View style={{ gap: 10 }}>
          {rows.map(([label, { clients, returned, percent }, color]) => (
            <View key={label} style={{ gap: 6 }}>
              <View style={[layout.row, layout.wrap]}>
                <Text style={[layout.text, layout.details]}>{label}</Text>
                <Text style={[layout.bold, { maxWidth: '100%' }]}>
                  {percent === null ? w.nobody : `${percent}% · ${returned}/${clients}`}
                </Text>
              </View>
              <View aria-hidden style={styles.bar}>
                <View
                  style={[styles.fill, { width: `${percent ?? 0}%`, backgroundColor: color }]}
                />
              </View>
            </View>
          ))}
          <Text style={layout.muted}>{w.notProof}</Text>
          <Text style={layout.muted}>
            {fill(w.period, {
              from: day(returns.from),
              to: day(returns.to),
            })}
          </Text>
        </View>
      </Card>
    </>
  );
}

const styles = themedStyles(() => ({
  // By the width of the words, so larger text moves to the next line instead of breaking.
  period: { minWidth: 88, flexBasis: 'auto', flexShrink: 0 },
  centered: { textAlign: 'center' },
  pair: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: {
    flexGrow: 1,
    flexShrink: 0,
    flexBasis: 'auto',
    minWidth: 130,
    maxWidth: '100%',
    gap: 4,
    padding: 16,
    borderRadius: 16,
    backgroundColor: colors.card,
  },
  big: { fontSize: 22, fontWeight: '800', color: colors.ink },
  bar: { height: 12, borderRadius: 6, overflow: 'hidden', backgroundColor: colors.soft },
  fill: { height: 12, borderRadius: 6 },
}));
