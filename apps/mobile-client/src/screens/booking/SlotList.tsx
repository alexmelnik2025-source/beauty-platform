import { memo, useMemo, useRef } from 'react';
import { useWindowDimensions, Text, View } from 'react-native';
import { timeDiscount } from '../DiscountedTime';
import { useLargeText } from '../useLargeText';
import type { Locale, Slot } from '../../api';
import { dayParts } from '../../booking';
import { handyFirst, handyWords } from '../../handyTimes';
import { formatPrice } from '../../format';
import type { Dictionary } from '../../i18n';
import { colors, Pressable } from '../../ui';
import { clockText } from '../../us';
import { themedStyles, useBranded, useTheme } from '../../theme';

// The same salon clock time can occur twice when daylight saving ends.
// Only disambiguate those times, without converting to the phone's zone.
export function slotLabels(slots: Slot[], show = (time: string) => time) {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const { time } of slots) {
    if (seen.has(time)) repeated.add(time);
    seen.add(time);
  }
  return slots.map(({ time, start }) => {
    if (!repeated.has(time)) return show(time);
    const instant = Date.parse(start);
    return Number.isFinite(instant)
      ? show(time) + ' · ' + new Date(instant).toISOString().slice(11, 16) + ' UTC'
      : show(time);
  });
}

export const SlotList = memo(function SlotList({
  slots,
  slotPrices,
  locale,
  currency,
  timeZone,
  t,
  busy,
  holdingSlot,
  pickTime,
}: {
  slots?: Slot[];
  slotPrices: Map<string, number>;
  locale: Locale;
  currency: string;
  /** The salon's: times read "3:30 PM" in the USA. */
  timeZone?: string;
  t: Dictionary;
  busy: boolean;
  holdingSlot: Slot | null;
  pickTime: (slot: Slot) => void;
}) {
  useTheme();
  const styles = useBranded(sheet);
  const { fontScale } = useWindowDimensions();
  const large = useLargeText() || fontScale > 1.4;
  const lastTap = useRef<{ start: string; at: number } | null>(null);
  function select(slot: Slot) {
    const at = performance.now();
    const previous = lastTap.current;
    if (busy || (previous?.start === slot.start && at - previous.at < 350)) return;
    lastTap.current = { start: slot.start, at };
    pickTime(slot);
  }
  const parts = useMemo(() => {
    const valid = Array.isArray(slots)
      ? slots.filter(
          (slot) => typeof slot?.start === 'string' && Number.isFinite(Date.parse(slot.start)),
        )
      : [];
    const handy = handyFirst(valid);
    const words = handyWords[locale];
    const groups = handy
      ? [
          { part: 'handy', title: words.recommended, slots: handy.recommended },
          { part: 'other', title: words.other, slots: handy.other },
        ].filter((group) => group.slots.length > 0)
      : dayParts(valid).map((group) => ({ ...group, title: t.book[group.part] }));
    return groups.map((group) => ({
      ...group,
      labels: slotLabels(group.slots, (time) => clockText(time, locale, timeZone)),
    }));
  }, [slots, locale, timeZone, t]);
  return (
    <>
      {parts.map((p) => (
        <View key={p.part} style={{ gap: 6 }}>
          <Text style={styles.muted}>{p.title}</Text>
          <View role="group" accessibilityLabel={p.title} style={styles.times}>
            {p.slots.map((slot, index) => {
              const time = p.labels[index]!;
              const selected = holdingSlot?.start === slot.start;
              const discount = timeDiscount(slot.discountPercent);
              const staff = Array.isArray(slot.staffIds) ? slot.staffIds : [];
              const price = discount && staff[0] ? slotPrices.get(staff[0]) : undefined;
              const listPrice =
                price && staff.every((id) => slotPrices.get(id) === price)
                  ? formatPrice(price, currency, locale)
                  : undefined;
              const label = [
                time,
                listPrice && `${t.visit.price} ${listPrice}`,
                discount && `${t.visit.discount} ${discount}`,
              ]
                .filter(Boolean)
                .join(' · ');
              return (
                <View key={slot.start} style={[styles.slotCell, large && { width: '100%' }]}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={label}
                    accessibilityState={{ selected, disabled: busy }}
                    aria-pressed={selected}
                    disabled={busy}
                    onPress={() => select(slot)}
                    style={[
                      styles.slot,
                      !!discount && styles.deal,
                      selected && styles.selected,
                      busy && !selected && styles.disabled,
                    ]}
                  >
                    <Text style={[styles.label, selected && styles.active]}>
                      {time}
                      {discount ? ` · ${discount}` : ''}
                    </Text>
                    {listPrice && (
                      <Text style={[styles.price, selected && styles.active]}>{listPrice}</Text>
                    )}
                  </Pressable>
                </View>
              );
            })}
          </View>
        </View>
      ))}
    </>
  );
});

const sheet = themedStyles(() => ({
  times: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 6 },
  slotCell: { width: '33.33%', minWidth: 92, maxWidth: '100%', paddingHorizontal: 2 },
  slot: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
    padding: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  deal: { borderRadius: 12 },
  selected: { backgroundColor: colors.accent, borderColor: colors.accentEdge },
  disabled: { opacity: 0.6 },
  label: {
    maxWidth: '100%',
    textAlign: 'center',
    color: colors.ink,
    fontWeight: '600',
    fontSize: 14,
  },
  price: {
    maxWidth: '100%',
    textAlign: 'center',
    color: colors.muted,
    fontSize: 12,
    textDecorationLine: 'line-through',
  },
  active: { color: colors.onAccent },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
}));
