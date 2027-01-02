import { useSingleTap } from './profile/useSingleTap';
import { useLargeText } from './useLargeText';
import { memo, useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import type { Locale, PublicLocation } from '../api';
import { withTax } from '../clientTax';
import { servicePriceText } from '../format';
import type { Dictionary } from '../i18n';
import { durationText } from '../salon';
import { PhotoThumbnail } from '../SalonPhotos';
import { colors, Pressable } from '../ui';
import { choiceLabel } from './clientAccessibility';
import { accentFill, themedStyles, useBranded, useTheme } from '../theme';

type Props = {
  service: PublicLocation['services'][number];
  currency: string;
  locale: Locale;
  t: Dictionary;
  /** A salon in the USA that adds sales tax on services. */
  taxed?: boolean;
  /** One specialist's own price: it does not start from anything. */
  exact?: boolean;
  selected?: boolean;
  onPress: () => void;
};

export function ServiceCard({ onPress, ...props }: Props) {
  // The salon creates a new booking closure on every tab change.
  const latest = useRef(onPress);
  useLayoutEffect(() => {
    latest.current = onPress;
  }, [onPress]);
  const press = useCallback(() => latest.current(), []);
  return <ServiceRow {...props} onPress={press} />;
}

const ServiceRow = memo(function ServiceRow({
  service: s,
  currency,
  locale,
  t,
  taxed,
  exact,
  selected,
  onPress,
}: Props) {
  useTheme();
  const styles = useBranded(sheet);
  const large = useLargeText();
  const press = useSingleTap(onPress);
  const detailId = useId();
  if (typeof s?.id !== 'string' || !s.id.trim() || typeof s.name !== 'string' || !s.name.trim())
    return null;

  const from = s.durationFromMinutes ?? s.durationMinutes;
  const to = s.durationToMinutes;
  const duration =
    Number.isSafeInteger(from) && from > 0
      ? Number.isSafeInteger(to) && to != null && to > from
        ? `${durationText(from, t.units)} – ${durationText(to, t.units)}`
        : durationText(from, t.units)
      : '';
  const priceFromGrosze = s.priceFromGrosze ?? s.priceGrosze;
  const price =
    Number.isSafeInteger(priceFromGrosze) && priceFromGrosze >= 0
      ? withTax(
          servicePriceText(
            { priceFromGrosze, priceToGrosze: s.priceToGrosze },
            currency,
            locale,
            exact ? '{price}' : t.book.priceFrom,
          ),
          taxed,
          locale,
        )
      : '';
  const details = [price, duration].filter(Boolean).join(' · ');
  return (
    <View style={styles.serviceCard}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          selected === undefined ? s.name : choiceLabel(s.name, duration, undefined, price)
        }
        accessibilityState={selected === undefined ? undefined : { selected }}
        aria-pressed={selected}
        accessibilityHint={selected === undefined && details ? details : undefined}
        aria-describedby={selected === undefined && details ? detailId : undefined}
        onPress={press}
        style={[styles.serviceRow, large && { flexDirection: 'column', alignItems: 'stretch' }]}
      >
        {s.photoUrl ? <PhotoThumbnail url={s.photoUrl} size="service" /> : null}
        <View style={large ? undefined : { flex: 1, minWidth: 0 }}>
          <Text style={[styles.body, large && { lineHeight: undefined }]}>{s.name}</Text>
          {details ? (
            <Text nativeID={detailId} style={styles.small}>
              {details}
            </Text>
          ) : null}
        </View>
        <View style={[styles.actionPill, large && { maxWidth: '100%' }]}>
          <Text style={styles.actionText}>{t.salon.bookService}</Text>
        </View>
      </Pressable>
      {s.description?.trim() ? <About text={s.description.trim()} name={s.name} /> : null}
    </View>
  );
});

/** Longer than about two lines at 320 px: folded until the client asks. */
const SHORT_ABOUT = 90;

/** The salon's own description of the service, under the card: tapping it does not book. */
function About({ text, name }: { text: string; name: string }) {
  const styles = useBranded(sheet);
  const [open, setOpen] = useState(false);
  if (text.length <= SHORT_ABOUT) return <Text style={styles.about}>{text}</Text>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name}. ${text}`}
      aria-expanded={open}
      onPress={() => setOpen(!open)}
      style={styles.more}
    >
      <Text numberOfLines={open ? undefined : 2} style={[styles.about, { flex: 1 }]}>
        {text}
      </Text>
      <Text aria-hidden style={styles.small}>
        {open ? '⌃' : '⌄'}
      </Text>
    </Pressable>
  );
}

const sheet = themedStyles(() => ({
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
    ...accentFill(),
    borderRadius: 22,
    paddingVertical: 8,
    paddingHorizontal: 12,
    maxWidth: '45%',
  },
  actionText: { textAlign: 'center', color: colors.onAccent, fontWeight: '700' },
  small: { color: colors.muted, fontSize: 14 },
  about: { color: colors.muted, fontSize: 14, lineHeight: undefined },
  more: { flexDirection: 'row', gap: 8, minHeight: 44, alignItems: 'center' },
  body: { color: colors.ink, fontSize: 15, lineHeight: 21 },
}));
