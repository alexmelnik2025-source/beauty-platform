import { Text } from 'react-native';
import { colors, Pressable } from '../ui';
import { themedStyles } from '../theme';

/** "‹ Sklep" at the top left of every screen inside the shop. */
export function ShopBack({
  label,
  a11yLabel,
  onPress,
}: {
  label: string;
  a11yLabel: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11yLabel}
      style={styles.back}
      onPress={onPress}
    >
      <Text style={styles.text}>{label}</Text>
    </Pressable>
  );
}

const styles = themedStyles(() => ({
  back: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start', maxWidth: '100%' },
  text: { fontWeight: '700', fontSize: 16, color: colors.ink },
}));
