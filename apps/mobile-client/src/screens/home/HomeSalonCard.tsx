import { useSingleTap } from '../profile/useSingleTap';
import { useLargeText } from '../useLargeText';
import { useId, useState, type ReactNode } from 'react';
import { Image, Platform, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import type { DirectorySalon, Locale } from '../../api';
import { API_URL } from '../../config';
import type { Dictionary } from '../../i18n';
import type { RecentSalon } from '../../recent';
import { formatKm } from '../../format';
import { oneDecimal } from '../../salonReviews';
import { colors, Pressable } from '../../ui';
import { favoriteLabel } from '../clientAccessibility';
import { reviewCount } from '../homeWords';

export function HomeSalonCard(props: {
  salon: RecentSalon;
  details?: DirectorySalon;
  variant: 'recommended' | 'recent' | 'ranked' | 'nearby';
  locale: Locale;
  t: Dictionary;
  onOpen: (salon: RecentSalon) => void;
  saved?: boolean;
  onFavorite?: () => void;
  saving?: boolean;
  favoriteHint?: string;
}) {
  const { salon, details, variant, locale, t } = props;
  const open = useSingleTap(() => props.onOpen(salon));
  const large = useLargeText();
  const nameId = useId();
  const scoreId = useId();
  const locationId = useId();
  const infoId = useId();
  const { width } = useWindowDimensions();
  const compact = variant === 'recent';
  const cardWidth = Math.min(width - 40, compact && !large ? 184 : 280);
  const photo = typeof details?.photoUrl === 'string' ? details.photoUrl.trim() : '';
  const count = details?.reviewCount != null && reviewCount(locale, details.reviewCount);
  const rating =
    count &&
    details.reviewCount > 0 &&
    typeof details.rating === 'number' &&
    details.rating >= 1 &&
    details.rating <= 5
      ? oneDecimal(details.rating, locale)
      : '';
  const score = rating && '★ ' + rating;
  const badge =
    variant === 'recommended'
      ? t.discovery.recommended
      : variant === 'ranked' && score
        ? [score, count].join(' · ')
        : '';
  const address = [details?.addressLine, details?.city]
    .map((part) => (typeof part === 'string' ? part.trim() : ''))
    .filter(Boolean)
    .join(', ');
  const location = [
    details?.distanceKm != null &&
      Number.isFinite(details.distanceKm) &&
      details.distanceKm >= 0 &&
      formatKm(details.distanceKm, locale) + ' km',
    address,
  ]
    .filter(Boolean)
    .join(' · ');
  const countInBadge = variant === 'ranked' && !!score;
  const info = [
    Array.isArray(details?.specialties) &&
      details.specialties
        .map((kind) => typeof kind === 'string' && t.specialty[kind])
        .filter((label) => typeof label === 'string')
        .join(', '),
    !countInBadge && count,
  ]
    .filter(Boolean)
    .join(' · ');
  const description = [
    rating && `${t.review.rating}: ${rating}`,
    countInBadge && count,
    location,
    info,
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <View style={{ width: cardWidth }}>
      <Pressable
        role="button"
        accessibilityLabel={salon.name}
        accessibilityHint={description}
        aria-describedby={
          [score && scoreId, location && locationId, info && infoId].filter(Boolean).join(' ') ||
          undefined
        }
        onPress={open}
        style={styles.card}
      >
        <View
          style={[
            styles.cover,
            large && !!badge && { flexDirection: 'column-reverse', justifyContent: 'flex-end' },
            { minHeight: cardWidth / (compact ? 1.8 : 280 / 180) },
          ]}
        >
          <SalonPhoto key={photo} photo={photo}>
            <Text
              numberOfLines={badge && !large ? 2 : undefined}
              style={[
                styles.placeholder,
                !!badge && !large && styles.underBadge,
                !badge && props.saved !== undefined && styles.underHeart,
              ]}
            >
              {salon.name}
            </Text>
          </SalonPhoto>
          {!!badge && (
            <View aria-hidden style={[styles.badge, large && styles.flowBadge]}>
              <Text nativeID={variant === 'ranked' ? scoreId : undefined} style={styles.badgeText}>
                {badge}
              </Text>
            </View>
          )}
        </View>
        <View style={[styles.title, large && { flexDirection: 'column', alignItems: 'stretch' }]}>
          <Text nativeID={nameId} style={[styles.name, large && { flex: 0, width: '100%' }]}>
            {salon.name}
          </Text>
          {!!score && variant !== 'ranked' && (
            <Text nativeID={scoreId} aria-hidden style={styles.score}>
              {score}
            </Text>
          )}
        </View>
        {!!location && (
          <Text nativeID={locationId} style={styles.detail}>
            {location}
          </Text>
        )}
        {!!info && (
          <Text nativeID={infoId} style={styles.detail}>
            {info}
          </Text>
        )}
      </Pressable>
      {props.saved !== undefined && (
        <Pressable
          role="button"
          aria-pressed={props.saved}
          accessibilityState={{ selected: props.saved, disabled: props.saving }}
          accessibilityLabel={
            Platform.OS === 'web'
              ? props.saved
                ? t.favorites.remove
                : t.favorites.add
              : favoriteLabel(t, props.saved, salon.name)
          }
          aria-describedby={nameId}
          accessibilityHint={props.favoriteHint}
          disabled={props.saving}
          onPress={props.onFavorite}
          style={styles.heart}
        >
          <Text aria-hidden style={[styles.heartText, large && { fontSize: 16 }]}>
            {props.saved ? '♥' : '♡'}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

function SalonPhoto({ photo, children }: { photo: string; children: ReactNode }) {
  const [failed, setFailed] = useState(false);
  if (!photo || failed) return children;
  return (
    <Image
      accessible={false}
      aria-hidden
      source={{ uri: API_URL + photo }}
      resizeMode="cover"
      style={styles.photo}
      onError={() => setFailed(true)}
    />
  );
}

const styles = StyleSheet.create({
  card: { gap: 4, alignItems: 'stretch' },
  cover: {
    width: '100%',
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: colors.salonPlaceholder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  photo: { ...StyleSheet.absoluteFill, width: '100%', height: '100%' },
  placeholder: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    width: '100%',
    color: colors.salonPlaceholderText,
    fontSize: 18,
    fontWeight: '700',
    textAlign: 'center',
  },
  underBadge: { marginTop: 50 },
  underHeart: { marginTop: 56 },
  badge: {
    position: 'absolute',
    left: 10,
    top: 10,
    maxWidth: '75%',
    borderRadius: 16,
    backgroundColor: colors.card,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  flowBadge: {
    position: 'relative',
    left: 0,
    top: 0,
    alignSelf: 'flex-start',
    margin: 10,
    marginRight: 64,
    maxWidth: '70%',
    minHeight: 44,
    justifyContent: 'center',
  },
  badgeText: { fontWeight: '600', color: colors.ink, fontSize: 12 },
  heart: {
    position: 'absolute',
    right: 6,
    top: 6,
    backgroundColor: colors.card,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heartText: { color: colors.ink, fontSize: 23 },
  title: {
    flexDirection: 'row',
    alignItems: 'baseline',
    paddingHorizontal: 8,
    gap: 6,
    marginTop: 4,
  },
  name: { flex: 1, minWidth: 0, fontWeight: '700', fontSize: 17, color: colors.ink },
  score: { fontWeight: '600', color: colors.ink },
  detail: { color: colors.muted, fontSize: 14 },
});
