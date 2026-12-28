import { useLargeText } from './useLargeText';
import { useId } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { Locale, PublicLocation } from '../api';
import { servicePriceText } from '../format';
import type { Dictionary } from '../i18n';
import { durationText } from '../salon';
import { PhotoThumbnail } from '../SalonPhotos';
import { colors, Pressable } from '../ui';
import { choiceLabel } from './clientAccessibility';

export function ServiceCard({
  service: s,
  currency,
  locale,
  t,
  selected,
  onPress,
}: {
  service: PublicLocation['services'][number];
  currency: string;
  locale: Locale;
  t: Dictionary;
  selected?: boolean;
  onPress: () => void;
}) {
  const large = useLargeText();
  const detailId = useId();
  const from = s.durationFromMinutes ?? s.durationMinutes;
  const to = s.durationToMinutes ?? from;
  const duration =
    from === to
      ? durationText(from, t.units)
      : `${durationText(from, t.units)} – ${durationText(to, t.units)}`;
  const price = servicePriceText(s, currency, locale, t.book.priceFrom);
  return (
    <View style={styles.serviceCard}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          selected === undefined ? s.name : choiceLabel(s.name, duration, undefined, price)
        }
        accessibilityState={selected === undefined ? undefined : { selected }}
        aria-pressed={selected}
        accessibilityHint={selected === undefined ? `${price} · ${duration}` : undefined}
        aria-describedby={selected === undefined ? detailId : undefined}
        onPress={onPress}
        style={[styles.serviceRow, large && { flexDirection: 'column', alignItems: 'stretch' }]}
      >
        {s.photoUrl ? <PhotoThumbnail url={s.photoUrl} size="service" /> : null}
        <View style={large ? undefined : { flex: 1, minWidth: 0 }}>
          <Text style={[styles.body, large && { lineHeight: undefined }]}>{s.name}</Text>
          <Text nativeID={detailId} style={styles.small}>
            {price} · {duration}
          </Text>
        </View>
        <View style={[styles.actionPill, large && { maxWidth: '100%' }]}>
          <Text style={styles.actionText}>{t.salon.bookService}</Text>
        </View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  serviceCard: {
    backgroundColor: colors.card,
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
    gap: 2,
  },
  serviceRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  actionPill: {
    backgroundColor: colors.ink,
    borderRadius: 22,
    paddingVertical: 8,
    paddingHorizontal: 12,
    maxWidth: '45%',
  },
  actionText: { textAlign: 'center', color: 'white', fontWeight: '700' },
  small: { color: colors.muted, fontSize: 14 },
  body: { color: colors.ink, fontSize: 15, lineHeight: 21 },
});
