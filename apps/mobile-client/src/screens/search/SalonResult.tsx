import { memo } from 'react';
import { Text, View } from 'react-native';
import type { DirectorySalon, Locale } from '../../api';
import { ratingText, salonAddress } from '../../format';
import type { Dictionary } from '../../i18n';
import { shortDistance } from '../../offers';
import { OpenNow } from '../../OpenNow';
import { salonPriceText } from '../../salon';
import { themedStyles, useTheme } from '../../theme';
import { Button, colors } from '../../ui';
import { wrapText } from '../profile/text';
import { useLargeText } from '../useLargeText';
import { Picture } from './parts';

/** A salon looked for by its name, street or city. */
export const SalonResult = memo(function SalonResult(props: {
  salon: DirectorySalon;
  t: Dictionary;
  locale: Locale;
  onOpen: (salon: DirectorySalon) => void;
}) {
  useTheme();
  const large = useLargeText();
  const { salon, t, locale } = props;
  const price = salonPriceText(salon, t, locale);
  const about = [
    ratingText(salon, '★ {rating} ({n})', locale),
    salon.distanceKm !== null && shortDistance(salon.distanceKm, locale, salon.timezone),
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <View role="article" aria-label={salon.name} style={styles.card}>
      <View style={[styles.top, large && { flexDirection: 'column' }]}>
        <Picture url={salon.photoUrl} name={salon.name} size={88} />
        <View style={large ? styles.wide : styles.facts}>
          <Text role="heading" aria-level={2} style={styles.name}>
            {salon.name}
          </Text>
          <Text style={styles.small}>{salonAddress(salon)}</Text>
          <OpenNow salon={salon} t={t} locale={locale} />
          {about ? <Text style={styles.small}>{about}</Text> : null}
          {price ? <Text style={styles.price}>{price}</Text> : null}
        </View>
      </View>
      <Button
        kind="secondary"
        label={t.catalog.open}
        a11yLabel={`${t.catalog.open}, ${salon.name}`}
        onPress={() => props.onOpen(salon)}
      />
    </View>
  );
});

const styles = themedStyles(() => ({
  card: {
    backgroundColor: colors.card,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.line,
    gap: 12,
  },
  top: { flexDirection: 'row', gap: 14 },
  facts: { flex: 1, minWidth: 0, gap: 3 },
  wide: { alignSelf: 'stretch', gap: 3 },
  name: { ...wrapText, color: colors.ink, fontSize: 18, fontWeight: '700' },
  price: { ...wrapText, color: colors.ink, fontSize: 15, fontWeight: '600' },
  small: { ...wrapText, color: colors.muted, fontSize: 15 },
}));
