import { Text } from 'react-native';
import { colors, Pressable } from '../../ui';
import { wrapText } from '../profile/text';
import { themedStyles, useTheme } from '../../theme';

/** One line of the Market that leads to another screen. */
export function LinkRow({ label, onPress }: { label: string; onPress: () => void }) {
  useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={s.row}
    >
      <Text style={s.label}>{label}</Text>
      <Text aria-hidden style={s.arrow}>
        ›
      </Text>
    </Pressable>
  );
}

const s = themedStyles(() => ({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 14,
    backgroundColor: colors.background,
  },
  label: { ...wrapText, flex: 1, fontSize: 16, fontWeight: '600', color: colors.ink },
  arrow: { fontSize: 20, fontWeight: '600', color: colors.ink },
}));
