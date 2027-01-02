import { useSingleTap } from './profile/useSingleTap';
import { useLargeText } from './useLargeText';
import { memo } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import type { Dictionary } from '../i18n';
import type { RecentSalon } from '../recent';
import { Button, colors } from '../ui';
import { themedStyles, useTheme } from '../theme';

/**
 * Tasks 402, 414, 415: "Ostatnio oglądane" — the salons opened last on this device, a tap opens
 * one; "Wyczyść listę" forgets them. On the start screen and in "Moje wizyty". Nothing when empty.
 */
export const RecentSalons = memo(function RecentSalons(props: {
  t: Dictionary;
  recent: RecentSalon[];
  onOpen: (salon: RecentSalon) => void;
  onClear: () => void;
}) {
  useTheme();
  const { t } = props;
  const { width, fontScale } = useWindowDimensions();
  const large = useLargeText();
  const clear = useSingleTap(props.onClear);
  if (props.recent.length === 0) return null;
  return (
    <View role="group" aria-label={t.catalog.recent} style={styles.recent}>
      <Text role="heading" aria-level={2} style={styles.recentTitle}>
        {t.catalog.recent}
      </Text>
      <View
        style={width <= 390 || fontScale >= 1.3 || large ? styles.recentColumn : styles.recentRow}
      >
        {props.recent.map((salon) => (
          <RecentLink
            key={salon.slug}
            slug={salon.slug}
            name={salon.name}
            namesake={props.recent.some(
              (other) => other.slug !== salon.slug && other.name === salon.name,
            )}
            onOpen={props.onOpen}
          />
        ))}
      </View>
      <Button kind="link" label={t.catalog.recentClear} onPress={clear} />
    </View>
  );
});

const RecentLink = memo(function RecentLink({
  slug,
  name,
  namesake,
  onOpen,
}: RecentSalon & {
  namesake: boolean;
  onOpen: (salon: RecentSalon) => void;
}) {
  useTheme();
  const open = useSingleTap(() => onOpen({ slug, name }));
  return (
    <View style={styles.salon}>
      <Button
        kind="link"
        label={name}
        a11yLabel={namesake ? `${name}, ${slug}` : name}
        onPress={open}
      />
    </View>
  );
});

const styles = themedStyles(() => ({
  recent: { gap: 2 },
  recentTitle: { color: colors.muted, fontSize: 13, fontWeight: '700', letterSpacing: 1 },
  salon: { minWidth: 44, maxWidth: '100%' },
  recentColumn: { gap: 4 },
  recentRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', columnGap: 4 },
}));
