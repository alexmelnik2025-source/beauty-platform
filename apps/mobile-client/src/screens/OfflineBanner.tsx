import { Text, View } from 'react-native';
import type { Locale } from '../api';
import { formatInstant } from '../format';
import { fill } from '../i18n';
import { colors } from '../ui';
import { deviceTimeZone } from '../us';
import { offlineWords } from './offlineWords';
import { themedStyles } from '../theme';

/** "No internet. Showing data from 2 Jan, 08:40" — by the phone's clock: it read them then. */
export function OfflineBanner({ readAt, locale }: { readAt: number; locale: Locale }) {
  const words = offlineWords[locale];
  const when = formatInstant(new Date(readAt).toISOString(), locale, {
    timeZone: deviceTimeZone(),
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  return (
    <View role="status" accessibilityLiveRegion="polite" testID="offline" style={styles.banner}>
      <Text style={styles.title}>{words.title}</Text>
      <Text style={styles.text}>{fill(words.from, { when })}</Text>
    </View>
  );
}

const styles = themedStyles(() => ({
  banner: {
    gap: 2,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: colors.soft,
  },
  title: { fontSize: 14, fontWeight: '700', color: colors.ink },
  text: { fontSize: 14, color: colors.ink },
}));
