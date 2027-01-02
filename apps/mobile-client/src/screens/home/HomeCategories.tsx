import { useLargeText } from '../useLargeText';
import { memo, useRef } from 'react';
import { ScrollView, Text, View, useWindowDimensions } from 'react-native';
import type { Specialty } from '../../api';
import type { Dictionary } from '../../i18n';
import { colors, Pressable } from '../../ui';
import { HomeIcon } from './HomeIcon';
import { themedStyles, useTheme } from '../../theme';

const rows = [
  ['all', 'barber', 'hairdresser', 'nails'],
  ['cosmetologist', 'brows_lashes', 'makeup', 'massage'],
] as const;

export const HomeCategories = memo(function HomeCategories({
  t,
  onSearch,
}: {
  t: Dictionary;
  onSearch: (specialty?: Specialty) => void;
}) {
  useTheme();
  const { width, fontScale } = useWindowDimensions();
  const large = useLargeText() || fontScale >= 1.5;
  const lastPress = useRef<{ kind: string; time: number } | null>(null);
  const tiles = (
    <>
      {rows.map((row) => (
        <View key={row[0]} style={[styles.row, large && { flexDirection: 'column' }]}>
          {row.map((kind) => {
            const label = kind === 'all' ? t.catalog?.allKinds : t.specialty?.[kind];
            if (typeof label !== 'string' || !label.trim()) return null;
            return (
              <Pressable
                key={kind}
                role="button"
                accessibilityLabel={label}
                onPress={() => {
                  const time = performance.now();
                  if (lastPress.current?.kind === kind && time - lastPress.current.time < 300)
                    return;
                  lastPress.current = { kind, time };
                  onSearch(kind === 'all' ? undefined : kind);
                }}
                style={[
                  styles.tile,
                  large
                    ? { flexDirection: 'row' }
                    : { width: Math.min(width - 40, 90 * Math.max(1, fontScale)) },
                ]}
              >
                <View style={styles.square}>
                  <HomeIcon name={kind} />
                </View>
                <Text style={[styles.label, large && { flex: 1, textAlign: 'left' }]}>{label}</Text>
              </Pressable>
            );
          })}
        </View>
      ))}
    </>
  );
  return large ? (
    <View style={styles.grid}>{tiles}</View>
  ) : (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.grid}
    >
      {tiles}
    </ScrollView>
  );
});
const styles = themedStyles(() => ({
  grid: { flexDirection: 'column', gap: 12 },
  row: { flexDirection: 'row', gap: 8 },
  tile: { alignItems: 'center', gap: 6 },
  square: {
    width: 72,
    height: 72,
    borderRadius: 16,
    backgroundColor: colors.categorySurface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    maxWidth: '100%',
    color: colors.ink,
    textAlign: 'center',
    fontSize: 13,
    fontWeight: '500',
  },
}));
