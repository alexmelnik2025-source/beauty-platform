import { Text, View } from 'react-native';
import type { Locale, TillCheck } from '../api';
import { formatPrice } from '../day';
import { fill, type Dictionary } from '../i18n';
import { signed } from '../tillClose';
import { tillWarnings } from '../tillCheck';
import { colors } from '../ui';

export function TillCheckSection({
  check,
  t,
  locale,
}: {
  check: TillCheck;
  t: Dictionary;
  locale: Locale;
}) {
  const money = (n: number) => formatPrice(n, check.currency, locale);
  const warnings = tillWarnings(check, t, money);
  const { week, card } = check;
  const showWeek =
    warnings.length > 0 || week.cashDifferenceGrosze !== 0 || week.cardDifferenceGrosze !== 0;
  if (!showWeek && card.countedGrosze === null) return null;
  const day = (date: string) => `${date.slice(8, 10)}.${date.slice(5, 7)}`;
  return (
    <View style={{ gap: 4, minWidth: 0, maxWidth: '100%' }} testID="till-check">
      {card.countedGrosze !== null && (
        <Text>
          {fill(t.tillCheck.cardLine, {
            counted: money(card.countedGrosze),
            expected: money(card.expectedGrosze ?? 0),
          })}
        </Text>
      )}
      {warnings.map((line) => (
        <Text key={line} role="status" accessibilityLiveRegion="polite">
          {line}
        </Text>
      ))}
      {showWeek && (
        <Text style={{ color: colors.muted }}>
          {fill(t.tillCheck.week, {
            from: day(week.from),
            to: day(week.to),
            cash: signed(week.cashDifferenceGrosze, money),
            card: signed(week.cardDifferenceGrosze, money),
          })}
        </Text>
      )}
      {warnings.length > 0 && <Text style={{ color: colors.muted }}>{t.tillCheck.hint}</Text>}
    </View>
  );
}
