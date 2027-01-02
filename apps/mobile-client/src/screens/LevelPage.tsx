import { Text, View } from 'react-native';
import type { ClientLoyaltyCard, Locale } from '../api';
import { bonusMoney, tierEarns, tierText, timesText } from '../bonus';
import { formatPercent, formatPrice } from '../format';
import { fill, type Dictionary } from '../i18n';
import { themedStyles, useTheme } from '../theme';
import { Card, colors } from '../ui';
import { WalletProgress } from './WalletProgress';
import { walletWords } from './walletWords';
import { wrapText } from './profile/text';

/**
 * N26 "Twój poziom" (docs/vibni/bonusy-2-urovni.png, on the right): how far the next tier is,
 * what every tier gives, and an example. The discount is added by the salon at payment, so it
 * is not counted in the example.
 */
export function LevelPage({
  card,
  t,
  locale,
}: {
  card: ClientLoyaltyCard;
  t: Dictionary;
  locale: Locale;
}) {
  useTheme();
  const w = walletWords[locale];
  const tier = card.tier!;
  const text = tierText(t, card, locale)!;
  const currency = tier.currency ?? card.currency ?? 'PLN';
  const reached = (value: number) =>
    tier.basis === 'visits' ? String(value) : formatPrice(value, currency, locale);
  const times = card.tiers!.find((row) => row.name === tier.current?.name)?.bonusTenths ?? 10;
  const cashback = card.earning?.cashbackPercent ?? 0;
  const price = 200;
  return (
    <View style={{ gap: 12 }}>
      <Card>
        <View style={{ gap: 10 }}>
          <View style={styles.row}>
            <Text style={[styles.name, styles.grow]}>{tier.current?.name ?? text.title}</Text>
            <Text style={styles.strong}>
              {reached(tier.value)}
              {tier.next ? ` / ${reached(tier.next.threshold)}` : ''}
            </Text>
          </View>
          {tier.next ? (
            <WalletProgress value={tier.value} total={tier.next.threshold} label={text.detail} />
          ) : null}
          <Text style={styles.muted}>
            {text.detail}. {fill(w.levelPeriod, { days: String(tier.periodDays) })}
          </Text>
        </View>
      </Card>
      <Card>
        <View role="list" aria-label={w.levelRow}>
          {card.tiers!.map((row, i) => {
            const mine = row.name === tier.current?.name;
            const gives = [
              row.bonusTenths > 10 &&
                fill(w.levelBonuses, { times: timesText(row.bonusTenths, locale) }),
              row.discountPercent > 0 &&
                fill(w.levelDiscount, { percent: formatPercent(row.discountPercent, locale) }),
            ].filter(Boolean);
            return (
              <View
                key={row.threshold}
                role="listitem"
                style={[styles.row, i > 0 && styles.line, { paddingVertical: 10 }]}
              >
                <View style={styles.grow}>
                  <Text style={styles.strong}>
                    {mine ? fill(w.levelYou, { name: row.name }) : row.name}
                  </Text>
                  <Text style={styles.muted}>
                    {tier.basis === 'visits'
                      ? fill(w.levelVisits, { count: String(row.threshold) })
                      : fill(w.levelAmount, { amount: reached(row.threshold) })}
                  </Text>
                </View>
                <Text style={mine ? styles.strong : styles.muted}>{gives.join(' · ') || '—'}</Text>
              </View>
            );
          })}
        </View>
      </Card>
      {cashback > 0 ? (
        <>
          <Text role="heading" aria-level={2} style={styles.section}>
            {w.example}
          </Text>
          <Card>
            <View style={styles.row}>
              <Text style={[styles.strong, styles.grow]}>{w.exampleVisit}</Text>
              <Text style={styles.strong}>{bonusMoney(price, locale, false, currency)}</Text>
            </View>
            <View style={[styles.row, styles.line, { marginTop: 10, paddingTop: 10 }]}>
              <View style={styles.grow}>
                <Text style={styles.strong}>{w.exampleEarn}</Text>
                <Text style={styles.muted}>
                  {formatPercent(cashback, locale)}
                  {times > 10 ? ` ${timesText(times, locale)}` : ''}
                </Text>
              </View>
              <Text style={styles.strong}>
                {bonusMoney(tierEarns(price, cashback, times), locale, false, currency)}
              </Text>
            </View>
          </Card>
        </>
      ) : null}
      <Text style={styles.muted}>{w.levelNote}</Text>
    </View>
  );
}

const styles = themedStyles(() => ({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  grow: { flexGrow: 1, flexShrink: 1, flexBasis: 120 },
  line: { borderTopWidth: 1, borderTopColor: colors.line },
  name: { ...wrapText, fontSize: 20, fontWeight: '800', color: colors.ink },
  section: { ...wrapText, fontSize: 16, fontWeight: '700', color: colors.ink },
  strong: { ...wrapText, maxWidth: '100%', fontSize: 15, fontWeight: '700', color: colors.ink },
  muted: { ...wrapText, maxWidth: '100%', fontSize: 14, lineHeight: 20, color: colors.muted },
}));
