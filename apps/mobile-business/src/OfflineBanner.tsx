import { Platform, Text, View } from 'react-native';
import type { Dictionary } from './i18n';
import type { BusinessNetwork } from './network';
import { Pressable, colors } from './ui';
import { themedStyles } from './theme';

export function OfflineBanner({
  notice,
  t,
}: {
  notice: ReturnType<BusinessNetwork['snapshot']>;
  t: Dictionary;
}) {
  if (!notice) return null;
  const retry = notice.retry;
  return (
    <View style={styles.card} testID="offline-banner">
      <Text
        role="alert"
        accessibilityLiveRegion={Platform.OS === 'android' ? 'polite' : undefined}
        style={styles.title}
      >
        {t.offline.title}
      </Text>
      {__DEV__ && <Text style={styles.hint}>{t.offline.hint}</Text>}
      {(retry || notice.retrying) && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t.offline.retry}
          aria-busy={notice.retrying}
          disabled={!retry || notice.retrying}
          accessibilityState={{ busy: notice.retrying, disabled: !retry || !!notice.retrying }}
          onPress={retry}
          style={styles.retry}
        >
          <Text style={styles.retryText}>{t.offline.retry}</Text>
        </Pressable>
      )}
    </View>
  );
}
const styles = themedStyles(() => ({
  card: {
    padding: 14,
    gap: 8,
    marginHorizontal: 12,
    marginVertical: 6,
    backgroundColor: colors.card,
    borderRadius: 16,
  },
  title: { fontSize: 16, fontWeight: '700', color: colors.ink },
  retry: {
    borderRadius: 999,
    backgroundColor: colors.accent,
    alignSelf: 'flex-start',
    maxWidth: '100%',
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: 18,
    paddingVertical: 8,
  },
  retryText: { textAlign: 'center', color: colors.onAccent, fontSize: 16, fontWeight: '700' },
  hint: { fontSize: 14, color: colors.muted },
}));
