import { memo, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { Locale, Slot } from '../../api';
import { dayParts } from '../../booking';
import { formatPrice } from '../../format';
import type { Dictionary } from '../../i18n';
import { Chip, colors } from '../../ui';
import { DiscountedTime } from '../DiscountedTime';

export const SlotList = memo(function SlotList({
  slots,
  slotPrices,
  locale,
  currency,
  t,
  busy,
  holdingSlot,
  pickTime,
}: {
  slots?: Slot[];
  slotPrices: Map<string, number>;
  locale: Locale;
  currency: string;
  t: Dictionary;
  busy: boolean;
  holdingSlot: Slot | null;
  pickTime: (slot: Slot) => void;
}) {
  const parts = useMemo(() => dayParts(slots ?? []), [slots]);
  return (
    <>
      {parts.map((p) => (
        <View key={p.part} style={{ gap: 6 }}>
          <Text style={styles.muted}>{t.book[p.part]}</Text>
          <View role="group" accessibilityLabel={t.book[p.part]} style={styles.times}>
            {p.slots.map((slot) => {
              const select = () => void pickTime(slot);
              if (!slot.discountPercent) {
                return (
                  <View key={slot.start} style={styles.slotCell}>
                    <Chip
                      label={slot.time}
                      pressed={holdingSlot?.start === slot.start}
                      disabled={busy}
                      onPress={select}
                    />
                  </View>
                );
              }
              const prices = new Set(slot.staffIds.map((id) => slotPrices.get(id)));
              const listPrice = prices.size === 1 ? prices.values().next().value : undefined;
              return (
                <View key={slot.start} style={styles.slotCell}>
                  <DiscountedTime
                    time={slot.time}
                    percent={slot.discountPercent}
                    disabled={busy}
                    labels={t.visit}
                    listPrice={listPrice ? formatPrice(listPrice, currency, locale) : undefined}
                    onPress={select}
                  />
                </View>
              );
            })}
          </View>
        </View>
      ))}
    </>
  );
});

const styles = StyleSheet.create({
  times: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 6 },
  slotCell: { width: '33.33%', minWidth: 92, paddingHorizontal: 2 },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
});
