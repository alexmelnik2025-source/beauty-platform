import { memo, useEffect, useId, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import type { ClientApi, DirectorySalon, Locale } from '../api';
import { distanceText, formatPrice } from '../format';
import { fill, type Dictionary } from '../i18n';
import { useOpenNow, salonRatingContent } from '../OpenNow';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { useSingleTap } from './profile/useSingleTap';
import { nearestSalons } from '../location';
import { addressText } from '../salon';
import { errorText } from '../errors';
import { Button, Card, colors, ErrorText, Pressable } from '../ui';
import type { SalonAddress } from '../us';

const NEARBY_COUNT = 3;

/**
 * Task 401: "Inne salony w pobliżu" at the end of a salon page in the client app — up to three
 * salons of the catalogue nearest to this one (within 30 km), with the distance, "Otwarte teraz",
 * the stars and the lowest price; a tap opens that salon. Nothing without neighbours.
 */
export const NearbySalons = memo(function NearbySalons(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  slug: string;
  onOpen: (salon: DirectorySalon) => void;
}) {
  const { api, t, locale, slug } = props;
  const [salons, setSalons] = useState<DirectorySalon[]>([]);

  const detailsId = useId();
  const [attempt, setAttempt] = useState(0);
  const [failure, setFailure] = useState<{ reason: unknown } | null>(null);
  const error = failure ? errorText(failure.reason, t) : '';

  useEffect(() => {
    setSalons((old) => (old.length ? [] : old));
    setFailure(null);
    const controller = new AbortController();
    withNetworkTimeout(
      api.directory(
        { nearSalon: slug, pageSize: NEARBY_COUNT },
        { locale, signal: controller.signal, refresh: attempt > 0 },
      ),
    )
      .then((response) => {
        if (controller.signal.aborted || !Array.isArray(response?.items)) return;
        const { items } = response;
        const seen = new Set([slug]);
        const neighbours = nearestSalons(items, items.length).filter((salon) => {
          if (
            typeof salon.slug !== 'string' ||
            !salon.slug.trim() ||
            seen.has(salon.slug) ||
            typeof salon.name !== 'string' ||
            !salon.name.trim()
          )
            return false;
          seen.add(salon.slug);
          return true;
        });
        setSalons(neighbours.slice(0, NEARBY_COUNT));
      })
      .catch((reason) => {
        if (controller.signal.aborted) return;
        controller.abort();
        setFailure({ reason });
      });
    return () => {
      controller.abort();
    };
  }, [api, slug, locale, attempt]);

  if (!error && salons.length === 0) return null;
  return (
    <Card>
      <Text role="heading" aria-level={2} style={styles.section}>
        {t.salon.nearbyTitle}
      </Text>
      <View style={{ gap: 4, marginTop: 6 }}>
        {error ? (
          <>
            <ErrorText>{error}</ErrorText>
            <Button kind="secondary" label={t.retry} onPress={() => setAttempt(attempt + 1)} />
          </>
        ) : null}
        {salons.map((s) => (
          <NearbyLink
            key={s.slug}
            salon={s}
            t={t}
            locale={locale}
            detailsId={detailsId}
            onOpen={props.onOpen}
          />
        ))}
      </View>
    </Card>
  );
});

function NearbyLink({
  salon: s,
  t,
  locale,
  detailsId,
  onOpen,
}: {
  salon: DirectorySalon;
  t: Dictionary;
  locale: Locale;
  detailsId: string;
  onOpen: (salon: DirectorySalon) => void;
}) {
  const open = useSingleTap(() => onOpen(s));
  const status = useOpenNow({ salon: s, t, locale });
  const rating = salonRatingContent({ salon: s, t, locale, style: styles.strong });
  const address = addressText({
    addressLine: typeof s.addressLine === 'string' ? s.addressLine : '',
    postalCode: typeof s.postalCode === 'string' ? s.postalCode : '',
    city: typeof s.city === 'string' ? s.city : '',
    state: (s as SalonAddress).state,
  });
  const distance = distanceText(t.salon.nearbyDistance, s.distanceKm ?? 0, locale, s.timezone);
  const price =
    s.priceFromGrosze != null &&
    Number.isSafeInteger(s.priceFromGrosze) &&
    s.priceFromGrosze >= 0 &&
    typeof s.currency === 'string' &&
    /^[a-z]{3}$/i.test(s.currency)
      ? fill(t.catalog.priceFrom, {
          price: formatPrice(s.priceFromGrosze, s.currency, locale),
        })
      : undefined;
  return (
    <Pressable
      role="link"
      accessibilityLabel={
        Platform.OS === 'web'
          ? s.name
          : [s.name, address, distance, status?.text, rating?.label, price]
              .filter(Boolean)
              .join(', ')
      }
      {...(Platform.OS === 'web' && {
        'aria-describedby': `${detailsId}-${s.slug}`,
      })}
      onPress={open}
      style={({ pressed }) => [styles.item, pressed && { opacity: 0.6 }]}
    >
      <Text style={styles.name}>{s.name}</Text>
      <View nativeID={`${detailsId}-${s.slug}`} style={{ gap: 2 }}>
        <Text style={styles.small}>{address}</Text>
        <Text style={styles.small}>{distance}</Text>
        {status?.element}
        {rating?.element}
        {price ? <Text style={styles.strong}>{price}</Text> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  section: { color: colors.ink, fontSize: 17, fontWeight: '700' },
  item: { gap: 4, paddingVertical: 12, borderTopWidth: 1, borderTopColor: colors.line },
  name: { color: colors.accent, fontSize: 16, fontWeight: '700' },
  small: { color: colors.muted, fontSize: 14 },
  strong: { color: colors.ink, fontSize: 14, fontWeight: '600' },
});
