import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { addDays, todayIn, type Locale } from '../../api';
import { formatInstant } from '../../format';
import { basketParts } from '../../locales/basketParts';
import { colors, Pressable } from '../../ui';
import { themedStyles } from '../../theme';

/** "сегодня, 16:30", on the salon's clock. */
export function pickupMoment(at: string, timeZone: string, locale: Locale, now = new Date()) {
  const time = formatInstant(at, locale, {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const today = todayIn(timeZone, now);
  const date = todayIn(timeZone, new Date(at));
  const words = basketParts[locale];
  const day =
    date === today
      ? words.today
      : date === addDays(today, 1)
        ? words.tomorrow
        : formatInstant(at, locale, { timeZone, weekday: 'short', day: 'numeric', month: 'short' });
  return day + ', ' + time;
}

/** One line of a salon's card: when its products are collected. */
export function TimeRow(props: {
  locale: Locale;
  salon: string;
  value?: string;
  expanded: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const { expanded, disabled } = props;
  const words = basketParts[props.locale];
  const label = props.value ? words.pickup : words.when;
  const value = props.value || words.choose;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[label, value, props.salon].join(', ')}
      accessibilityState={{ expanded, disabled }}
      aria-expanded={expanded}
      disabled={disabled}
      onPress={props.onPress}
      style={styles.time}
    >
      <Text style={{ fontSize: 14.5, color: colors.ink }}>{label}</Text>
      <Text aria-live="polite" style={styles.moment}>
        {value} ›
      </Text>
    </Pressable>
  );
}

type Sum = { label: string; amount: string };

/** The bar under the basket: what is paid and one button. */
export function BasketFooter(props: {
  delivery?: Sum;
  total?: Sum;
  hint?: ReactNode;
  label: string;
  disabled?: boolean;
  busy?: boolean;
  /** Inside a salon's card instead of under the whole basket. */
  inCard?: boolean;
  onPress: () => void;
}) {
  const { delivery, total, disabled = false, busy = false } = props;
  return (
    <View style={[styles.footer, !total && { paddingTop: 13 }, props.inCard && styles.inCard]}>
      {delivery && (
        <View accessible style={styles.sum}>
          <Text style={styles.label}>{delivery.label}</Text>
          <Text style={styles.fee}>{delivery.amount}</Text>
        </View>
      )}
      {total && (
        <View accessible style={[styles.sum, delivery && { marginTop: -4 }]}>
          <Text style={styles.label}>{total.label}</Text>
          <Text style={styles.total}>{total.amount}</Text>
        </View>
      )}
      {typeof props.hint === 'string' ? <Text style={styles.label}>{props.hint}</Text> : props.hint}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.label}
        accessibilityState={{ disabled: disabled || busy, busy }}
        aria-busy={busy}
        disabled={disabled || busy}
        onPress={props.onPress}
        style={({ pressed }) => [
          styles.go,
          disabled && { backgroundColor: colors.disabledSurface },
          (pressed || busy) && { opacity: 0.6 },
        ]}
      >
        <Text style={[styles.goText, disabled && { color: colors.muted }]}>{props.label}</Text>
      </Pressable>
    </View>
  );
}

const styles = themedStyles(() => ({
  time: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    alignContent: 'center',
    gap: 6,
    backgroundColor: colors.quiet,
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  moment: { marginLeft: 'auto', fontSize: 14.5, fontWeight: '700', color: colors.ink },
  sum: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    columnGap: 8,
    marginTop: 12,
  },
  label: { flexShrink: 1, fontSize: 15, color: colors.muted },
  fee: { fontSize: 15, color: colors.ink },
  total: { fontSize: 20, fontWeight: '700', color: colors.ink },
  footer: {
    backgroundColor: colors.card,
    borderTopWidth: 1,
    borderColor: colors.quietLine,
    paddingHorizontal: 18,
    paddingBottom: 24,
    gap: 12,
  },
  inCard: { borderTopWidth: 0, paddingHorizontal: 0, paddingBottom: 0 },
  go: {
    minHeight: 52,
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  goText: { fontSize: 17, fontWeight: '700', textAlign: 'center', color: colors.onAccent },
}));
