import { dayAndMonth } from '../american';
import { Text, View } from 'react-native';
import type { Locale, TillCheck } from '../api';
import { formatPrice } from '../day';
import { fill, type Dictionary } from '../i18n';
import { signed } from '../tillClose';
import { isGrosze, isTillAmount, tillWarnings } from '../tillCheck';
import { colors } from '../ui';

function isDay(value: unknown) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export function TillCheckSection({
  check,
  t,
  locale,
}: {
  check: TillCheck;
  t: Dictionary;
  locale: Locale;
}) {
  if (typeof check?.currency !== 'string' || !/^[A-Za-z]{3}$/.test(check.currency)) return null;
  const money = (n: number) => formatPrice(n, check.currency, locale);
  const warnings = tillWarnings(check, t, money);
  const { week, card } = check;
  const counted = card?.countedGrosze;
  const expected = card?.expectedGrosze;
  const showCard = isTillAmount(counted) && isTillAmount(expected);
  const showWeek =
    isDay(week?.from) &&
    isDay(week.to) &&
    isGrosze(week.cashDifferenceGrosze) &&
    isGrosze(week.cardDifferenceGrosze) &&
    (warnings.length > 0 || week.cashDifferenceGrosze !== 0 || week.cardDifferenceGrosze !== 0);
  if (!showWeek && !showCard && !warnings.length) return null;
  return (
    <View style={{ gap: 4, minWidth: 0, maxWidth: '100%' }} testID="till-check">
      {showCard && (
        <Text style={{ color: colors.text }}>
          {fill(t.tillCheck.cardLine, {
            counted: money(counted),
            expected: money(expected),
          })}
        </Text>
      )}
      {warnings.map((line) => (
        <Text
          style={{ color: colors.text }}
          key={line}
          role="status"
          accessibilityLiveRegion="polite"
        >
          {line}
        </Text>
      ))}
      {showWeek && (
        <Text style={{ color: colors.muted }}>
          {fill(t.tillCheck.week, {
            from: dayAndMonth(week.from),
            to: dayAndMonth(week.to),
            cash: signed(week.cashDifferenceGrosze, money),
            card: signed(week.cardDifferenceGrosze, money),
          })}
        </Text>
      )}
      {warnings.length > 0 && <Text style={{ color: colors.muted }}>{t.tillCheck.hint}</Text>}
    </View>
  );
}
